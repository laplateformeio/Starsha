/**
 * Module paiement — boutique : produits, achat (Stripe Checkout), commandes, abonnements, téléchargements.
 *
 * Compte Stripe DU CLIENT : clés dans le .env (voir src/lib/stripe.ts). Rien n'est vendu tant que le module
 * est éteint ou que les clés manquent (paiementActif).
 *
 * Parcours d'un achat :
 *   1. /boutique : bouton « Acheter » ou « S'abonner » → POST /paiement/acheter → page de paiement Stripe ;
 *   2. Stripe prévient le site (POST /paiement/webhook, signé) → commandePayee : paiement rangé dans
 *      l'admin › Boutique › Paiements, stock diminué, e-mails (reçu au client, vente à l'entreprise) ;
 *   3. le client revient sur /boutique/merci (lien de téléchargement, espace abonné…). Si le retour arrive
 *      avant la notification, la commande est traitée au retour (une seule fois).
 * Abonnements : renouvellements (invoice.paid) rangés dans Paiements ; résiliation (par le client depuis son
 * espace Stripe, ou depuis l'admin) → statut « Abonnement résilié ».
 */
import { randomUUID, timingSafeEqual } from "node:crypto";
import { getCollectionSysteme, getCollectionTraduite, getEntreeSysteme } from "../../lib/contenus";
import { emdashServeur } from "../../lib/emdash-serveur";
import { marqueEmail } from "../../lib/emails-marques";
import { LANGUE_DEFAUT, LANGUES, avecContexte, langue, lien, locale, t } from "../../lib/langue";
import { mediaUrl } from "../../lib/media";
import { enregistrerPaiement, slugPaiement } from "../../lib/paiements";
import { euros, paiementActif, stripe } from "../../lib/stripe";
import { getInfos } from "../infos/data";
import { adresseLivraison, centimes, lireStock, natureDe, venteDe, type Nature, type Vente } from "./logique";

export { adresseLivraison, lireStock, natureDe, venteDe, type Nature, type Vente };

type Data = Record<string, any>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export const DUREE_PAIEMENT_S = 30 * 60;

export const STATUTS = {
	paye: "Payé",
	actif: "Abonnement actif",
	renouvele: "Payé (renouvellement)",
	echec: "Paiement refusé",
	resilie: "Abonnement résilié",
	rembourse: "Remboursé",
} as const;

export type Produit = {
	id: string;
	/** identifiant de la fiche en langue par défaut (stock) */
	ficheId: string;
	titre: string;
	titreDefaut: string;
	description: string;
	image: Data | null;
	prix: number; // centimes
	vente: Vente;
	nature: Nature;
	fraisPort: number; // centimes
	fichier: Data | null;
	stock: number | null;
	disponible: boolean;
};

export async function getProduits(): Promise<Produit[]> {
	const [{ entries }, { entries: parDefaut }] = await Promise.all([
		getCollectionTraduite("produits", { status: "published", limit: 200 }),
		getCollectionSysteme("produits", { status: "published", limit: 200 }),
	]);
	const groupe = (e: any) => String(e.data?.translationGroup || e.data?.id || e.id);
	const defauts = new Map((parDefaut as any[]).map((e) => [groupe(e), e]));
	return (entries as any[])
		.map((e) => {
			const id = groupe(e);
			const d: Data = e.data ?? {};
			// Prix, stock, fichier : ceux de la fiche d'origine (identiques dans toutes les langues)
			const o: Data = defauts.get(id)?.data ?? d;
			const stock = lireStock(o.stock);
			const nature = natureDe(o.nature);
			const fichier = o.fichier && typeof o.fichier === "object" ? o.fichier : null;
			return {
				ordre: Number.isFinite(Number(d.ordre)) && d.ordre !== null ? Number(d.ordre) : 999,
				id,
				ficheId: String(o.id ?? defauts.get(id)?.id ?? e.id),
				titre: str(d.title),
				titreDefaut: str(o.title) || str(d.title),
				description: str(d.description),
				image: d.image && typeof d.image === "object" ? d.image : o.image && typeof o.image === "object" ? o.image : null,
				prix: centimes(o.prix),
				vente: venteDe(o.vente),
				nature,
				fraisPort: nature === "livraison" ? centimes(o.frais_port) : 0,
				fichier,
				stock,
				// Prix ≥ 0,50 € (minimum de Stripe), en stock, fichier présent pour un téléchargement
				disponible: centimes(o.prix) >= 50 && stock !== 0 && (nature !== "fichier" || Boolean(mediaUrl(fichier))),
			};
		})
		.filter((p) => p.titre)
		.sort((a, b) => a.ordre - b.ordre || a.titre.localeCompare(b.titre, locale()))
		.map(({ ordre, ...p }) => p);
}

/** Pays de livraison (réglages) → codes ISO pour Stripe */
const PAYS: Record<string, string> = {
	France: "FR", Belgique: "BE", Suisse: "CH", Luxembourg: "LU", Monaco: "MC", Allemagne: "DE", Espagne: "ES",
	Italie: "IT", "Pays-Bas": "NL", Portugal: "PT", "Royaume-Uni": "GB", "États-Unis": "US", Canada: "CA",
};

export async function getReglagesBoutique() {
	const { entry } = await getEntreeSysteme("reglages_paiement", "reglages");
	const d: Data = (entry?.data as Data) ?? {};
	const code = langue();
	const tr: Data = code !== LANGUE_DEFAUT && d.traductions && typeof d.traductions === "object" ? ((d.traductions as Data)[code] ?? {}) : {};
	const jours = Number(d.jours_telechargement);
	const pays = (Array.isArray(d.pays) ? d.pays : []).map((p: unknown) => PAYS[str(p)]).filter(Boolean);
	return {
		intro: str(tr.intro) || (code === LANGUE_DEFAUT ? str(d.intro) : ""),
		cgv: str(d.cgv),
		pays: pays.length ? pays : ["FR"],
		joursTelechargement: Number.isFinite(jours) && jours > 0 ? Math.min(Math.floor(jours), 3650) : 30,
		emailNotification: str(d.email_notification),
	};
}

/** « 45,00 € », « 60,00 € / mois », « 300,00 € / an » */
export function prixAffiche(p: Pick<Produit, "prix" | "vente">) {
	const prix = euros(p.prix, locale());
	return p.vente === "mensuel" ? t("{prix} / mois", { prix }) : p.vente === "annuel" ? t("{prix} / an", { prix }) : prix;
}

// ── File d'attente : une écriture à la fois (stock, commandes notifiées deux fois) ─────────────────
let file: Promise<unknown> = Promise.resolve();
function enFile<T>(travail: () => Promise<T>): Promise<T> {
	const suite = file.then(travail, travail);
	file = suite.catch(() => undefined);
	return suite;
}

// ── Achat ──────────────────────────────────────────────────────────────────────────────────────

/** Page de paiement Stripe pour un produit ; null + message si impossible */
export type ErreurAchat = "ferme" | "introuvable" | "epuise" | "indisponible" | "stripe";

/** Messages des erreurs (?erreur=<code> sur la boutique : jamais de texte libre dans l'adresse) */
export const MESSAGES_ERREUR: Record<ErreurAchat | "espace", string> = {
	ferme: "Le paiement en ligne n'est pas disponible pour le moment.",
	introuvable: "Ce produit n'existe plus.",
	epuise: "Ce produit est épuisé.",
	indisponible: "Ce produit n'est pas disponible pour le moment.",
	stripe: "Le paiement en ligne est indisponible pour le moment. Réessayez plus tard ou contactez-nous.",
	espace: "Votre espace abonné n'a pas pu s'ouvrir. Répondez à l'e-mail de votre abonnement : nous vous aiderons.",
};

export async function acheter(produitId: string, origine: string): Promise<{ url: string } | { erreur: ErreurAchat }> {
	if (!paiementActif()) return { erreur: "ferme" };
	const produit = (await getProduits()).find((p) => p.id === produitId);
	if (!produit) return { erreur: "introuvable" };
	if (!produit.disponible) return { erreur: produit.stock === 0 ? "epuise" : "indisponible" };
	const reglages = await getReglagesBoutique();
	const code = langue();
	const abonnement = produit.vente !== "unique";
	const interval = produit.vente === "annuel" ? "year" : "month";
	const metadata = { produit: produit.id, langue: code };
	const image = mediaUrl(produit.image);
	// Stripe n'affiche que des images publiques en https
	const images = image && origine.startsWith("https://") ? [new URL(image, origine).href] : undefined;
	const ligne = (nom: string, montant: number, description?: string, photos?: string[]) => ({
		quantity: 1,
		price_data: {
			currency: "eur",
			unit_amount: montant,
			product_data: { name: nom, ...(description ? { description: description.slice(0, 300) } : {}), ...(photos ? { images: photos } : {}) },
			...(abonnement ? { recurring: { interval } } : {}),
		},
	});
	const livraison = produit.nature === "livraison";
	const params: Record<string, any> = {
		mode: abonnement ? "subscription" : "payment",
		line_items: [ligne(produit.titre, produit.prix, produit.description, images)],
		locale: code === "fr" ? "fr" : code === "en" ? "en" : "auto",
		success_url: `${origine}${lien("/boutique/merci")}?session={CHECKOUT_SESSION_ID}`,
		cancel_url: `${origine}${lien("/boutique")}?paiement=annule`,
		expires_at: Math.floor(Date.now() / 1000) + DUREE_PAIEMENT_S,
		metadata,
		billing_address_collection: "auto",
	};
	if (livraison) {
		params.shipping_address_collection = { allowed_countries: reglages.pays };
		params.phone_number_collection = { enabled: true };
		if (abonnement) {
			// Abonnement avec livraison (box…) : frais de port ajoutés à chaque échéance
			if (produit.fraisPort) params.line_items.push(ligne(t("Livraison"), produit.fraisPort));
		} else {
			params.shipping_options = [
				{
					shipping_rate_data: {
						type: "fixed_amount",
						fixed_amount: { amount: produit.fraisPort, currency: "eur" },
						display_name: produit.fraisPort ? t("Livraison") : t("Livraison offerte"),
					},
				},
			];
		}
	}
	if (abonnement) params.subscription_data = { metadata };
	else {
		params.payment_intent_data = { metadata };
		// Client Stripe créé à l'achat : retrouvé facilement dans le tableau de bord Stripe
		params.customer_creation = "always";
	}
	try {
		const session = await stripe().checkout.sessions.create(params as any);
		if (!session.url) throw new Error("Stripe n'a pas donné de page de paiement");
		return { url: session.url };
	} catch (err) {
		console.error("[paiement] page de paiement non créée :", (err as Error)?.message ?? err);
		return { erreur: "stripe" };
	}
}

// ── Commandes ──────────────────────────────────────────────────────────────────────────────────

const idDe = (v: unknown) => (typeof v === "string" ? v : str((v as Data)?.id));

const traitees = new Set<string>();

/** Commande payée (webhook ou retour du client) : rangée dans Paiements, stock, e-mails. Une seule fois. */
export async function commandePayee(locals: { emdash?: any }, session: Data, origine: string) {
	const produitId = str(session.metadata?.produit);
	if (!produitId || session.payment_status !== "paid") return null;
	const resultat = await enFile(async () => {
		if (traitees.has(session.id)) return null;
		const { entry } = await getEntreeSysteme("paiements", slugPaiement(session.id));
		if (entry) {
			traitees.add(session.id);
			return null;
		}
		const code = LANGUES.includes(str(session.metadata?.langue)) ? str(session.metadata?.langue) : LANGUE_DEFAUT;
		const produit = (await avecContexte({ langue: code, chemin: "/boutique" }, () => getProduits())).find((p) => p.id === produitId);
		const abonnement = session.mode === "subscription";
		const client: Data = session.customer_details ?? {};
		const cle = randomUUID();
		const id = await enregistrerPaiement(locals, {
			reference: session.id,
			type: abonnement ? "Abonnement" : "Achat",
			statut: abonnement ? STATUTS.actif : STATUTS.paye,
			produit: produit?.titreDefaut || str(session.metadata?.nom) || produitId,
			produit_id: produitId,
			montant: Number(session.amount_total) || 0,
			nom: str(client.name) || str(session.collected_information?.shipping_details?.name),
			email: str(client.email),
			telephone: str(client.phone),
			adresse_livraison: adresseLivraison(session),
			stripe_paiement: idDe(session.payment_intent),
			stripe_abonnement: idDe(session.subscription),
			stripe_client: idDe(session.customer),
			langue: code,
			lien: cle,
		});
		// Pas enregistrée (base indisponible…) : rien d'autre n'est fait (ni stock, ni e-mails) et
		// l'erreur remonte jusqu'au webhook, qui répond 500 : Stripe renverra la notification plus tard
		if (!id) throw new Error(`commande ${session.id} non enregistrée`);
		traitees.add(session.id);
		// Stock (fiche d'origine) : un de moins
		if (produit && produit.stock !== null) {
			try {
				const { entries } = await getCollectionSysteme("produits", { limit: 200 });
				const fiche = (entries as any[]).find((e) => String(e.data?.id ?? e.id) === produit.ficheId);
				const restant = lireStock(fiche?.data?.stock);
				if (fiche && restant !== null)
					await emdashServeur(locals).handleContentUpdate("produits", produit.ficheId, { data: { stock: Math.max(0, restant - 1) } });
			} catch (err) {
				console.error("[paiement] stock non mis à jour :", err);
			}
		}
		return { id, produit, code, cle, client, abonnement };
	});
	if (!resultat) return null;
	await avecContexte({ langue: resultat.code, chemin: "/boutique" }, () =>
		prevenirCommande(locals, { session, origine, ...resultat }),
	);
	return resultat;
}

/** Retour du client sur /boutique/merci?session=… : état de la commande (et traitement si Stripe n'a pas encore prévenu) */
export async function retourCommande(locals: { emdash?: any }, sessionId: string, origine: string) {
	if (!/^cs_[A-Za-z0-9_]{6,200}$/.test(sessionId) || !paiementActif()) return null;
	let session: Data;
	try {
		session = (await stripe().checkout.sessions.retrieve(sessionId)) as unknown as Data;
	} catch {
		return null;
	}
	if (!str(session.metadata?.produit)) return null;
	let traitee: Awaited<ReturnType<typeof commandePayee>> = null;
	if (session.payment_status === "paid") {
		try {
			traitee = await commandePayee(locals, session, origine);
		} catch (err) {
			// Le paiement est bien fait : la commande sera enregistrée à la prochaine notification de Stripe
			console.error("[paiement] commande non enregistrée au retour du client :", (err as Error)?.message ?? err);
		}
	}
	const produit = (await getProduits()).find((p) => p.id === str(session.metadata?.produit)) ?? null;
	// Clé des liens du client (téléchargement, espace abonné) : celle de la commande qui vient d'être
	// enregistrée (une relecture dans la même requête donnerait l'ancienne version), sinon celle de sa fiche
	let cle = traitee?.cle ?? "";
	if (!cle) {
		const { entry } = await getEntreeSysteme("paiements", slugPaiement(session.id));
		cle = str((entry?.data as Data | undefined)?.lien);
	}
	return {
		paye: session.payment_status === "paid",
		produit,
		email: str(session.customer_details?.email),
		abonnement: session.mode === "subscription",
		telechargement: produit?.nature === "fichier" && cle ? lienClient("telechargement", session.id, cle) : null,
		espace: session.mode === "subscription" && cle ? lienClient("abonnement", session.id, cle) : null,
	};
}

/** Lien personnel du client (téléchargement, espace abonné) : /paiement/<type>/<référence>?c=<clé> */
export const lienClient = (type: "telechargement" | "abonnement", reference: string, cle: string) =>
	`${lien(`/paiement/${type}/${slugPaiement(reference)}`)}?c=${encodeURIComponent(cle)}`;

/** Fiche de paiement d'un lien client, si la clé est la bonne */
export async function paiementDuLien(slug: string, cle: string) {
	if (!/^[a-z0-9_-]{6,120}$/.test(slug) || !cle) return null;
	const { entry } = await getEntreeSysteme("paiements", slug);
	const d: Data | undefined = entry?.data as Data | undefined;
	const attendue = str(d?.lien);
	if (!d || !attendue || attendue.length !== cle.length) return null;
	if (!timingSafeEqual(Buffer.from(attendue), Buffer.from(cle))) return null;
	return { id: String(d.id ?? entry!.id), d };
}

/** Téléchargement d'un fichier acheté (lien valable N jours, pas après un remboursement) */
export async function telecharger(locals: { emdash?: any }, slug: string, cle: string, origine: string): Promise<Response> {
	const trouve = await paiementDuLien(slug, cle);
	const refus = (message: string, statut: number) => new Response(message, { status: statut, headers: { "Content-Type": "text/plain; charset=utf-8" } });
	if (!trouve) return refus(t("Lien de téléchargement invalide."), 404);
	const { d } = trouve;
	if (str(d.statut) === STATUTS.rembourse) return refus(t("Cette commande a été remboursée : le fichier n'est plus disponible."), 410);
	const reglages = await getReglagesBoutique();
	const creation = d.createdAt instanceof Date ? d.createdAt.getTime() : Date.parse(String(d.createdAt ?? d.created_at ?? ""));
	if (Number.isFinite(creation) && Date.now() - creation > reglages.joursTelechargement * 86_400_000)
		return refus(t("Ce lien de téléchargement a expiré. Répondez à l'e-mail de votre commande pour en recevoir un nouveau."), 410);
	const produit = (await getProduits()).find((p) => p.id === str(d.produit_id));
	const url = mediaUrl(produit?.fichier);
	if (!produit || !url) return refus(t("Le fichier n'est plus disponible. Contactez-nous."), 404);
	const fichier = await fetch(new URL(url, origine));
	if (!fichier.ok || !fichier.body) return refus(t("Le fichier n'est plus disponible. Contactez-nous."), 502);
	const nom = str(produit.fichier?.filename) || `${produit.titre}`;
	try {
		await emdashServeur(locals).handleContentUpdate("paiements", trouve.id, { data: { telechargements: (Number(d.telechargements) || 0) + 1 } });
	} catch {}
	return new Response(fichier.body, {
		headers: {
			"Content-Type": fichier.headers.get("Content-Type") ?? "application/octet-stream",
			"Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
			"Cache-Control": "private, no-store",
			"X-Robots-Tag": "noindex",
		},
	});
}

/** Espace abonné Stripe (moyen de paiement, factures, résiliation) */
export async function espaceAbonne(slug: string, cle: string, origine: string): Promise<string | null> {
	const trouve = await paiementDuLien(slug, cle);
	const client = str(trouve?.d.stripe_client);
	if (!client || !paiementActif()) return null;
	try {
		const portail = await stripe().billingPortal.sessions.create({ customer: client, return_url: `${origine}${lien("/boutique")}`, locale: langue() === "en" ? "en" : "fr" } as any);
		return portail.url;
	} catch (err) {
		console.error("[paiement] espace abonné non ouvert (portail client à activer dans Stripe ?) :", (err as Error)?.message ?? err);
		return null;
	}
}

// ── Abonnements : renouvellements, échecs, résiliations ───────────────────────────────────────────

async function paiementsDeLAbonnement(abonnement: string) {
	const { entries } = await getCollectionSysteme("paiements", { limit: 50, where: { stripe_abonnement: abonnement } });
	return (entries as any[]).map((e) => ({ id: String(e.data?.id ?? e.id), d: (e.data ?? {}) as Data }));
}

const abonnementDeFacture = (facture: Data) =>
	idDe(facture.parent?.subscription_details?.subscription) || idDe(facture.subscription);

/** Échéance d'abonnement payée (pas la première : déjà rangée avec la commande) */
export async function renouvellement(locals: { emdash?: any }, facture: Data) {
	if (facture.billing_reason === "subscription_create") return false;
	const abonnement = abonnementDeFacture(facture);
	if (!abonnement) return false;
	return enFile(async () => {
		if (traitees.has(facture.id)) return false;
		const lignes = await paiementsDeLAbonnement(abonnement);
		const origine = lignes.find((l) => l.d.type === "Abonnement" && l.d.reference?.startsWith?.("cs_"))?.d;
		if (!origine) return false; // abonnement créé ailleurs que sur le site
		const id = await enregistrerPaiement(locals, {
			reference: facture.id,
			type: "Abonnement",
			statut: STATUTS.renouvele,
			produit: str(origine.produit),
			produit_id: str(origine.produit_id),
			montant: Number(facture.amount_paid) || 0,
			nom: str(facture.customer_name) || str(origine.nom),
			email: str(facture.customer_email) || str(origine.email),
			telephone: str(origine.telephone),
			adresse_livraison: str(origine.adresse_livraison),
			stripe_abonnement: abonnement,
			stripe_client: idDe(facture.customer),
			langue: str(origine.langue),
		});
		// Pas enregistré : erreur → le webhook répond 500 et Stripe renverra la notification
		if (!id) throw new Error(`renouvellement ${facture.id} non enregistré`);
		traitees.add(facture.id);
		// Abonnement réactivé après un échec de paiement
		const premiere = lignes.find((l) => l.d.reference?.startsWith?.("cs_"));
		if (premiere && str(premiere.d.statut) === STATUTS.echec)
			await emdashServeur(locals).handleContentUpdate("paiements", premiere.id, { data: { statut: STATUTS.actif } });
		return true;
	});
}

/** Statut de l'abonnement (fiche de la commande d'origine) : échec de paiement, résiliation */
export async function statutAbonnement(locals: { emdash?: any }, abonnement: string, statut: string, origine: string) {
	if (!abonnement) return false;
	const lignes = await paiementsDeLAbonnement(abonnement);
	const premiere = lignes.find((l) => str(l.d.reference).startsWith("cs_"));
	if (!premiere || str(premiere.d.statut) === statut || str(premiere.d.statut) === STATUTS.resilie) return false;
	await emdashServeur(locals).handleContentUpdate("paiements", premiere.id, { data: { statut } });
	const infos = await getInfos();
	const reglages = await getReglagesBoutique();
	const destinataire = reglages.emailNotification || infos.email;
	if (destinataire)
		await envoyer(locals, {
			to: destinataire,
			replyTo: str(premiere.d.email) || undefined,
			subject: `${statut === STATUTS.resilie ? "Abonnement résilié" : "Paiement d'abonnement refusé"} : ${str(premiere.d.produit)} — ${str(premiere.d.nom) || str(premiere.d.email)}`,
			text: [
				statut === STATUTS.resilie
					? "Un abonnement vient d'être résilié (par le client depuis son espace, ou depuis l'admin). Il ne sera plus prélevé."
					: "Le prélèvement d'un abonnement a été refusé par la banque du client. Stripe réessaie automatiquement dans les prochains jours et prévient le client ; sans paiement, l'abonnement sera résilié.",
				"",
				`${str(premiere.d.produit)}`,
				str(premiere.d.nom),
				str(premiere.d.email),
				"",
				`Détail : ${new URL("/_emdash/admin/plugins/forge-paiement/", origine).href}`,
			].join("\n"),
		});
	return true;
}

// ── E-mails ────────────────────────────────────────────────────────────────────────────────────

async function envoyer(locals: { emdash?: any }, message: { to: string; subject: string; text: string; replyTo?: string }) {
	const email = emdashServeur(locals).email;
	if (!email || (typeof email.isAvailable === "function" && !email.isAvailable())) {
		console.warn("[paiement] envoi d'e-mails non configuré : e-mail non envoyé à", message.to);
		return false;
	}
	try {
		await email.send(message, "paiement");
		return true;
	} catch (err) {
		console.error("[paiement] e-mail non envoyé :", err);
		return false;
	}
}

async function prevenirCommande(
	locals: { emdash?: any },
	r: { session: Data; origine: string; produit?: Produit; cle: string; client: Data; abonnement: boolean },
) {
	const infos = await getInfos();
	const reglages = await getReglagesBoutique();
	const nomSite = infos.nomCommercial || new URL(r.origine).host;
	const montant = Number(r.session.amount_total) || 0;
	const titre = r.produit?.titre ?? "";
	const adresse = adresseLivraison(r.session);
	const nom = str(r.client.name);
	const email = str(r.client.email);
	const telechargement = r.produit?.nature === "fichier" ? new URL(lienClient("telechargement", r.session.id, r.cle), r.origine).href : "";
	const espace = r.abonnement ? new URL(lienClient("abonnement", r.session.id, r.cle), r.origine).href : "";
	const periode = r.produit?.vente === "annuel" ? t("par an") : t("par mois");

	if (email)
		await envoyer(locals, {
			to: email,
			replyTo: infos.email || undefined,
			subject: r.abonnement ? t("Votre abonnement : {produit}", { produit: titre }) : t("Votre commande : {produit}", { produit: titre }),
			text: [
				nom ? t("Bonjour {nom},", { nom }) : t("Bonjour,"),
				"",
				r.abonnement ? t("Merci, votre abonnement est actif.") : t("Merci pour votre commande, le paiement est bien reçu."),
				marqueEmail(r.abonnement ? "abonnement" : "commande", langue()),
				"",
				r.abonnement
					? `${titre} — ${euros(montant, locale())} ${periode}`
					: `${titre} — ${t("Payé : {montant}", { montant: euros(montant, locale()) })}`,
				...(r.produit?.nature === "livraison" && adresse ? ["", t("Livraison à :"), adresse] : []),
				...(r.produit?.nature === "livraison" ? [t("Nous vous prévenons dès l'envoi de votre colis.")] : []),
				...(telechargement
					? ["", t("Télécharger votre fichier : {lien}", { lien: telechargement }), t("Ce lien est personnel et valable {jours} jours.", { jours: reglages.joursTelechargement })]
					: []),
				...(espace ? ["", t("Gérer votre abonnement (carte, factures, résiliation) : {lien}", { lien: espace })] : []),
				"",
				t("Le reçu de paiement vous est envoyé par Stripe, notre prestataire de paiement sécurisé."),
				infos.telephone
					? t("Une question ? Répondez simplement à cet e-mail ou appelez-nous au {tel}.", { tel: infos.telephone })
					: t("Une question ? Répondez simplement à cet e-mail."),
				"",
				nomSite,
			].join("\n"),
		});

	const destinataire = reglages.emailNotification || infos.email;
	if (!destinataire) return;
	await envoyer(locals, {
		to: destinataire,
		replyTo: email || undefined,
		subject: `${r.abonnement ? "Nouvel abonnement" : "Nouvelle vente"} : ${r.produit?.titreDefaut ?? str(r.session.metadata?.produit)} — ${euros(montant)}`,
		text: [
			r.abonnement
				? `Nouvel abonnement payé en ligne (${r.produit?.vente === "annuel" ? "prélevé chaque année" : "prélevé chaque mois"}).`
				: "Nouvelle vente payée en ligne.",
			...(r.produit?.nature === "livraison" ? ["À envoyer : une fois le colis parti, cliquez sur « Envoyé » dans l'admin › Boutique › Gestion des paiements (onglet À envoyer) ; le client reçoit un e-mail."] : []),
			...(r.produit?.nature === "fichier" ? ["Fichier à télécharger : le client a reçu son lien automatiquement."] : []),
			"",
			`${r.produit?.titreDefaut ?? ""} — ${euros(montant)}`,
			"",
			nom,
			email,
			str(r.client.phone),
			...(adresse ? ["", "Adresse de livraison :", adresse] : []),
			...(langue() !== LANGUE_DEFAUT ? ["", `Langue du client : ${langue().toUpperCase()} (répondez-lui dans sa langue)`] : []),
			"",
			`Tous les paiements : ${new URL("/_emdash/admin/plugins/forge-paiement/", r.origine).href}`,
		]
			.filter((l) => l !== undefined)
			.join("\n"),
	});
}

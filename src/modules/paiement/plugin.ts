/**
 * Plugin « Paiements » (module paiement).
 *
 * Page « Gestion des paiements » de l'admin (dossier Boutique) :
 *   - onglet « À envoyer » : objets et box d'abonnement payés à expédier (bouton « Envoyé » : le client reçoit un e-mail) ;
 *   - onglet « Paiements » : tous les paiements du site (boutique, abonnements, acomptes des réservations),
 *     avec Rembourser (achat) et Résilier (abonnement) ;
 *   - export Excel, état de Stripe (clés, mode test).
 * Encadré du tableau de bord : ventes du mois, colis à envoyer, abonnements actifs.
 *
 * Les remboursements et résiliations passent par Stripe (compte du client, clés dans le .env).
 */
import { definePlugin } from "emdash";
import { marqueEmail, type TypeEmail } from "../../lib/emails-marques";
import { LANGUE_DEFAUT, LANGUES, t } from "../../lib/langue";
import { euros, stripe, stripeConfigure, stripeEnTest } from "../../lib/stripe";
import { aEnvoyer, coche, colisPaye } from "./logique";

type Donnees = Record<string, unknown>;
type Fiche = { id: string; slug?: string | null; data: Donnees; createdAt?: string };
type Bloc = Record<string, unknown>;
type Ctx = {
	content?: {
		get: (c: string, id: string) => Promise<Fiche | null>;
		list: (c: string, o?: Record<string, unknown>) => Promise<{ items: Fiche[]; cursor?: string; nextCursor?: string; hasMore?: boolean }>;
		update?: (c: string, id: string, d: Donnees) => Promise<Fiche>;
	};
	email?: { send: (m: Record<string, unknown>) => Promise<void> };
	site?: { name?: string; url?: string };
	log: { warn: (m: string, d?: unknown) => void; error: (m: string, d?: unknown) => void; info?: (m: string, d?: unknown) => void };
	request?: Request;
};

const texte = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const FUSEAU = "Europe/Paris";
const STATUTS = { paye: "Payé", actif: "Abonnement actif", renouvele: "Payé (renouvellement)", echec: "Paiement refusé", resilie: "Abonnement résilié", rembourse: "Remboursé" };
/** Case cochée (selon la lecture : true ou 1) */
const centimesDe = (d: Donnees) => Math.round((Number(d.montant) || 0) * 100);
const creeLe = (f: Fiche) => {
	const v = (f.createdAt ?? (f.data as Donnees).createdAt) as unknown;
	const ms = v instanceof Date ? v.getTime() : Date.parse(String(v ?? ""));
	return Number.isFinite(ms) ? ms : 0;
};
const dateCourte = (ms: number) =>
	ms ? new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, day: "numeric", month: "short", year: "numeric" }).format(new Date(ms)) : "";

async function toutes(ctx: Ctx, collection: string): Promise<Fiche[]> {
	const fiches: Fiche[] = [];
	let cursor: string | undefined;
	do {
		const page = await ctx.content!.list(collection, { limit: 100, ...(cursor ? { cursor } : {}) });
		fiches.push(...(page.items ?? []));
		cursor = page.nextCursor ?? (page.hasMore ? page.cursor : undefined);
	} while (cursor && fiches.length < 5000);
	return fiches.sort((a, b) => creeLe(b) - creeLe(a));
}

const lienFiche = (f: Fiche, label: string): Bloc => ({ type: "link", label, target: { kind: "content", collection: "paiements", id: f.id }, appearance: "secondary" });


/** Badge court du statut */
function badge(d: Donnees) {
	const s = texte(d.statut);
	if (colisPaye(d) && (texte(d.type) === "Achat" || s === STATUTS.renouvele)) return coche(d.envoye) ? "Envoyé" : "À envoyer";
	return s || "—";
}

const peutRembourser = (d: Donnees) => [STATUTS.paye].includes(texte(d.statut)) && texte(d.type) === "Achat" && Boolean(texte(d.stripe_paiement));
const peutResilier = (d: Donnees) => [STATUTS.actif, STATUTS.echec].includes(texte(d.statut)) && Boolean(texte(d.stripe_abonnement));

// ── Page ─────────────────────────────────────────────────────────────────────

async function page(ctx: Ctx, onglet = 0): Promise<Bloc[]> {
	const paiements = await toutes(ctx, "paiements");
	const colis = paiements.filter((f) => aEnvoyer(f.data));
	const origine = ctx.request?.url ?? "http://localhost";
	const blocs: Bloc[] = [{ type: "header", text: "Paiements" }];
	if (!stripeConfigure())
		blocs.push({
			type: "banner",
			variant: "error",
			title: "Stripe n'est pas connecté",
			description: "Rien ne peut être vendu. Ajoutez STRIPE_SECRET_KEY et STRIPE_WEBHOOK_SECRET dans le .env du site (voir le README, partie « Le module paiement »), puis redémarrez le site.",
		});
	else if (stripeEnTest())
		blocs.push({ type: "banner", title: "Mode test", description: "Clé Stripe de test : aucun vrai paiement. Carte de test : 4242 4242 4242 4242, date future, n'importe quel code." });
	blocs.push(...statistiques(paiements));
	blocs.push({
		type: "actions",
		elements: [
			{ type: "link", label: `Exporter tous les paiements (Excel, ${paiements.length})`, target: { kind: "external", url: new URL("/paiement/paiements.csv", origine).href }, appearance: "secondary" },
			{ type: "link", label: "Voir la boutique", target: { kind: "external", url: new URL("/boutique", origine).href }, appearance: "secondary" },
			{ type: "link", label: "Tableau de bord Stripe", target: { kind: "external", url: "https://dashboard.stripe.com/" }, appearance: "secondary" },
		],
	});
	blocs.push({
		type: "tab",
		default_tab: onglet,
		panels: [
			{ label: `À envoyer (${colis.length})`, blocks: ongletAEnvoyer(colis) },
			{ label: `Paiements (${paiements.length})`, blocks: ongletPaiements(paiements) },
		],
	});
	return blocs;
}

function statistiques(paiements: Fiche[]): Bloc[] {
	const mois = new Intl.DateTimeFormat("en-CA", { timeZone: FUSEAU, year: "numeric", month: "2-digit" }).format(new Date());
	const duMois = paiements.filter((f) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSEAU, year: "numeric", month: "2-digit" }).format(new Date(creeLe(f))) === mois);
	const encaisse = duMois.filter((f) => texte(f.data.statut) !== STATUTS.rembourse).reduce((s, f) => s + centimesDe(f.data), 0);
	return [
		{
			type: "stats",
			items: [
				{ label: "Encaissé ce mois-ci", value: euros(encaisse) },
				{ label: "Paiements ce mois-ci", value: String(duMois.length) },
				{ label: "Abonnements actifs", value: String(paiements.filter((f) => texte(f.data.statut) === STATUTS.actif).length) },
			],
		},
	];
}

function ongletAEnvoyer(colis: Fiche[]): Bloc[] {
	if (!colis.length) return [{ type: "empty", title: "Aucun colis à envoyer", description: "Les objets payés à expédier apparaissent ici." }];
	return [
		{ type: "context", text: "Une fois le colis parti, cliquez sur « Envoyé » : le client reçoit un e-mail." },
		{
			type: "table",
			page_action_id: "envoyer_page",
			columns: [
				{ key: "date", label: "Payé le" },
				{ key: "produit", label: "Produit" },
				{ key: "client", label: "Client" },
				{ key: "adresse", label: "Adresse de livraison" },
				{ key: "envoye", label: "Envoyé", format: "element" },
				{ key: "voir", label: "Fiche", format: "element" },
			],
			rows: colis.slice(0, 200).map((f) => ({
				date: dateCourte(creeLe(f)),
				produit: `${texte(f.data.produit)}${texte(f.data.statut) === STATUTS.renouvele ? " (renouvellement)" : ""}`,
				client: [texte(f.data.nom), texte(f.data.telephone), texte(f.data.email)].filter(Boolean).join(" · "),
				adresse: texte(f.data.adresse_livraison).split("\n").join(", "),
				envoye: { type: "button", action_id: "envoye", label: "Envoyé", style: "primary", value: f.id },
				voir: lienFiche(f, "Ouvrir"),
			})),
		},
	];
}

function ongletPaiements(paiements: Fiche[]): Bloc[] {
	if (!paiements.length) return [{ type: "empty", title: "Aucun paiement pour l'instant", description: "Les ventes de la boutique, les abonnements et les acomptes des réservations apparaîtront ici." }];
	return [
		{ type: "context", text: "Rembourser : le client est remboursé par Stripe (sous 5 à 10 jours) et reçoit un e-mail. Résilier : l'abonnement s'arrête tout de suite, plus aucun prélèvement. Les remboursements d'abonnements et d'acomptes se font depuis le tableau de bord Stripe ou la page Gestion des réservations." },
		{
			type: "table",
			page_action_id: "paiements_page",
			columns: [
				{ key: "date", label: "Date" },
				{ key: "produit", label: "Produit" },
				{ key: "client", label: "Client" },
				{ key: "montant", label: "Montant" },
				{ key: "statut", label: "Statut", format: "badge" },
				{ key: "action", label: "Action", format: "element" },
				{ key: "voir", label: "Fiche", format: "element" },
			],
			rows: paiements.slice(0, 300).map((f) => {
				const d = f.data;
				const qui = texte(d.nom) || texte(d.email);
				const action = peutRembourser(d)
					? {
							type: "button",
							action_id: "rembourser",
							label: "Rembourser",
							style: "danger",
							value: f.id,
							confirm: { title: "Rembourser ce paiement ?", text: `${qui} — ${texte(d.produit)} : ${euros(centimesDe(d))} remboursés par Stripe. Le client recevra un e-mail.`, confirm: "Rembourser", deny: "Retour", style: "danger" },
						}
					: peutResilier(d)
					? {
							type: "button",
							action_id: "resilier",
							label: "Résilier",
							style: "danger",
							value: f.id,
							confirm: { title: "Résilier cet abonnement ?", text: `${qui} — ${texte(d.produit)} : plus aucun prélèvement à partir d'aujourd'hui. Le client recevra un e-mail.`, confirm: "Résilier", deny: "Retour", style: "danger" },
						}
					: { type: "context", text: "—" };
				return {
					date: dateCourte(creeLe(f)),
					produit: [texte(d.produit), texte(d.type)].filter(Boolean).join(" · "),
					client: [texte(d.nom), texte(d.email)].filter(Boolean).join(" · "),
					montant: euros(centimesDe(d)),
					statut: badge(d),
					action,
					voir: lienFiche(f, "Ouvrir"),
				};
			}),
		},
	];
}

async function encadre(ctx: Ctx): Promise<Bloc[]> {
	const paiements = await toutes(ctx, "paiements");
	const nbColis = paiements.filter((f) => aEnvoyer(f.data)).length;
	const [stats] = statistiques(paiements);
	const items = (stats.items as Bloc[]).slice(0, 1);
	items.push({ label: "À envoyer", value: String(nbColis) });
	return [
		{ type: "stats", items },
		{ type: "actions", elements: [{ type: "link", label: "Voir les paiements", target: { kind: "plugin-page", path: "/" }, appearance: "primary" }] },
	];
}

// ── Actions ──────────────────────────────────────────────────────────────────

/** Nom de l'entreprise (signature des e-mails) */
async function nomEntreprise(ctx: Ctx) {
	try {
		const { items } = await ctx.content!.list("infos", { limit: 5 });
		const fiche = items.find((i: Fiche & { locale?: string }) => !i.locale || i.locale === LANGUE_DEFAUT) ?? items[0];
		return texte(fiche?.data?.nom_commercial) || ctx.site?.name || "";
	} catch {
		return ctx.site?.name ?? "";
	}
}

/** E-mail au client, dans sa langue */
async function prevenirClient(ctx: Ctx, d: Donnees, sujet: string, corps: string[], type: TypeEmail = "visiteur") {
	const to = texte(d.email);
	if (!to || !ctx.email) return false;
	const code = LANGUES.includes(texte(d.langue)) ? texte(d.langue) : LANGUE_DEFAUT;
	const nom = texte(d.nom);
	try {
		await ctx.email.send({
			to,
			subject: t(sujet, { produit: texte(d.produit) }, code),
			text: [nom ? t("Bonjour {nom},", { nom }, code) : t("Bonjour,", {}, code), "", ...corps.map((l, i) => t(l, { produit: texte(d.produit), montant: euros(centimesDe(d), code === "fr" ? "fr-FR" : "en-GB") }, code) + (i === 0 ? `\n${marqueEmail(type, code)}` : "")), "", await nomEntreprise(ctx)].join("\n"),
		});
		return true;
	} catch (err) {
		ctx.log.error("Paiements : e-mail non envoyé", { erreur: String((err as Error)?.message ?? err) });
		return false;
	}
}

async function marquerEnvoye(ctx: Ctx, id: string) {
	const fiche = await ctx.content?.get("paiements", id);
	if (!fiche || !ctx.content?.update) return { message: "Paiement introuvable : rechargez la page.", type: "error" as const };
	if (coche(fiche.data.envoye)) return { message: "C'était déjà fait.", type: "info" as const };
	await ctx.content.update("paiements", id, { envoye: true });
	const envoye = await prevenirClient(ctx, fiche.data, "Votre commande est partie : {produit}", ["Bonne nouvelle : votre commande « {produit} » vient d'être envoyée.", "Merci pour votre confiance !"], "commande-envoyee");
	return envoye
		? { message: `Marqué envoyé : ${texte(fiche.data.nom)} a reçu un e-mail.`, type: "success" as const }
		: { message: "Marqué envoyé, mais l'e-mail n'a pas pu partir : prévenez le client vous-même.", type: "info" as const };
}

async function rembourser(ctx: Ctx, id: string) {
	const fiche = await ctx.content?.get("paiements", id);
	if (!fiche || !ctx.content?.update) return { message: "Paiement introuvable : rechargez la page.", type: "error" as const };
	if (!peutRembourser(fiche.data)) return { message: "Ce paiement ne peut pas être remboursé d'ici (déjà remboursé ?).", type: "info" as const };
	if (!stripeConfigure()) return { message: "Stripe n'est pas connecté : remboursement impossible. Rien n'est changé.", type: "error" as const };
	let montant = 0;
	try {
		const remb = await stripe().refunds.create({ payment_intent: texte(fiche.data.stripe_paiement), metadata: { paiement: id } }, { idempotencyKey: `remboursement-paiement-${id}` });
		montant = remb.amount;
	} catch (err) {
		ctx.log.error("Paiements : remboursement refusé par Stripe", { erreur: String((err as Error)?.message ?? err) });
		return { message: "Stripe a refusé le remboursement : rien n'est changé. Vérifiez dans votre tableau de bord Stripe.", type: "error" as const };
	}
	await ctx.content.update("paiements", id, { statut: STATUTS.rembourse });
	const envoye = await prevenirClient(ctx, fiche.data, "Remboursement : {produit}", ["Votre commande « {produit} » a été remboursée : {montant}.", "Le remboursement apparaît sur votre compte sous 5 à 10 jours."]);
	return envoye
		? { message: `Remboursé (${euros(montant)}) : ${texte(fiche.data.nom) || texte(fiche.data.email)} a reçu un e-mail.`, type: "success" as const }
		: { message: `Remboursé (${euros(montant)}), mais l'e-mail n'a pas pu partir : prévenez le client vous-même.`, type: "info" as const };
}

async function resilier(ctx: Ctx, id: string) {
	const fiche = await ctx.content?.get("paiements", id);
	if (!fiche || !ctx.content?.update) return { message: "Paiement introuvable : rechargez la page.", type: "error" as const };
	if (!peutResilier(fiche.data)) return { message: "Cet abonnement est déjà résilié.", type: "info" as const };
	if (!stripeConfigure()) return { message: "Stripe n'est pas connecté : résiliation impossible. Rien n'est changé.", type: "error" as const };
	try {
		await stripe().subscriptions.cancel(texte(fiche.data.stripe_abonnement));
	} catch (err) {
		const message = String((err as Error)?.message ?? err);
		// Déjà résilié chez Stripe : on aligne l'admin
		if (!/canceled|cancelled|No such subscription/i.test(message)) {
			ctx.log.error("Paiements : résiliation refusée par Stripe", { erreur: message });
			return { message: "Stripe a refusé la résiliation : rien n'est changé. Vérifiez dans votre tableau de bord Stripe.", type: "error" as const };
		}
	}
	await ctx.content.update("paiements", id, { statut: STATUTS.resilie });
	const envoye = await prevenirClient(ctx, fiche.data, "Abonnement résilié : {produit}", ["Votre abonnement « {produit} » est résilié : il ne sera plus prélevé."]);
	return envoye
		? { message: `Abonnement résilié : ${texte(fiche.data.nom) || texte(fiche.data.email)} a reçu un e-mail.`, type: "success" as const }
		: { message: "Abonnement résilié, mais l'e-mail n'a pas pu partir : prévenez le client vous-même.", type: "info" as const };
}

export function createPlugin() {
	return definePlugin({
		id: "forge-paiement",
		version: "1.0.0",
		displayName: "Paiements",
		capabilities: ["email:send", "content:write"],
		admin: {
			pages: [{ path: "/", label: "Gestion des paiements", icon: "credit-card", group: "Boutique" }],
			widgets: [{ id: "paiements", size: "third", title: "Boutique" }],
		},
		routes: {
			admin: {
				permission: "plugins:read",
				handler: async (routeCtx) => {
					const ctx = routeCtx as unknown as Ctx;
					try {
						if (routeCtx.ui?.surface === "dashboard-widget") return { blocks: await encadre(ctx) };
						const action = (routeCtx.input ?? {}) as { type?: string; action_id?: string; value?: unknown };
						if (action.type === "block_action") {
							const id = String(action.value ?? "");
							// Action d'abord, page ensuite : le tableau montre le nouvel état
							if (action.action_id === "envoye") {
								const toast = await marquerEnvoye(ctx, id);
								return { blocks: await page(ctx, 0), toast };
							}
							if (action.action_id === "rembourser") {
								const toast = await rembourser(ctx, id);
								return { blocks: await page(ctx, 1), toast };
							}
							if (action.action_id === "resilier") {
								const toast = await resilier(ctx, id);
								return { blocks: await page(ctx, 1), toast };
							}
						}
						return { blocks: await page(ctx) };
					} catch (err) {
						ctx.log.error("Paiements : page non affichée", { erreur: String((err as Error)?.message ?? err) });
						return { blocks: [{ type: "banner", variant: "error", title: "Paiements indisponibles", description: "Rechargez la page. Si le problème continue, demandez une maintenance." }] };
					}
				},
			},
		},
	});
}

export default createPlugin;

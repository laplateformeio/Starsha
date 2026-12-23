/**
 * Module réservation — côté serveur (mode « Agenda du site »).
 *
 * Repris du projet laforge-booking (Mourtalla Sall) : le calcul des créneaux, des places
 * et le jeton anti-robot viennent tels quels de son code (dossier ./logique) ; ici, Payload
 * est remplacé par les rubriques EmDash :
 *   - « Prestations réservables » (prestations_resa) : durée, places par créneau, prix, horaires propres ;
 *   - « Réservations » (reservations) : une fiche par rendez-vous ;
 *   - « Réglages des réservations » (reglages_resa) : horaires généraux, fermetures, délais, messages.
 *
 * Trois modes (Réglages des réservations › Mode), comme dans son projet :
 *   - Agenda du site : le site calcule les créneaux libres et attribue les places (`reserver`) ;
 *   - Demande : le visiteur propose un créneau des horaires d'ouverture, sans contrôle des places ;
 *     la demande est rangée dans Réservations et peut partir vers un webhook (`demander`) ;
 *   - Cal.com : le site affiche l'agenda Cal.com du client (`calcom`) ; rien n'est enregistré ici.
 *
 * Deux réservations ne peuvent pas prendre la même place : les enregistrements passent
 * l'un après l'autre (file d'attente dans le serveur Node, voir `enFile`).
 */
import { marqueEmail } from "../../lib/emails-marques";
import { randomBytes } from "node:crypto";
import { getCollectionSysteme, getEntreeSysteme } from "../../lib/contenus";
import { emdashServeur } from "../../lib/emdash-serveur";
import { prixNombre, prixTexte } from "../../lib/format";
import { LANGUE_DEFAUT, LANGUES, avecContexte, langue, lien, locale, t } from "../../lib/langue";
import { getCollectionTraduite } from "../../lib/contenus";
import { getInfos } from "../infos/data";
import {
	APPOINTMENT_MODE_LABELS,
	validate,
	type AppointmentMode,
	type FormValues,
} from "../../components/reservation/lib/validation";
import {
	appointmentsOverlap,
	calculateAvailableSlots,
	createReservationToken,
	isValidISODate,
	isValidReservationToken,
	isWithinBookingRange,
	type AvailableSlot,
} from "./logique/slot-utils";
import type {
	PayloadBookingAvailability,
	PayloadBookingException,
	PayloadBookingReservation,
} from "./logique/types";
import { icsReservation } from "./ics";
import { DELAI_PLACE_GARDEE_MS, DUREE_PAIEMENT_S, euros, modePaiement, montantEnLigne, paiementActif, stripe, stripeConfigure, type ModePaiement } from "./paiement";
import { enregistrerPaiement } from "../../lib/paiements";
import { fusionnerExceptions, lienCalcom, versDisponibilites, versExceptions } from "./saisie";

/** Fuseau horaire des rendez-vous */
export const FUSEAU = "Europe/Paris";

export const STATUTS = { attente: "En attente", confirmee: "Confirmée", annulee: "Annulée", paiement: "Paiement en attente" } as const;

export type Mode = "agenda" | "demande" | "calcom";
const MODES: Record<string, Mode> = { "Agenda du site": "agenda", Demande: "demande", "Cal.com": "calcom" };



/** Lieux de l'admin → valeurs du formulaire */
const LIEUX: Record<string, AppointmentMode> = { "Sur place": "salon", "À domicile": "domicile", "En visio": "visio" };

/** Secret des jetons du formulaire : RESERVATION_SECRET du .env, sinon un secret tiré au démarrage du serveur */
const SECRET = (() => {
	const v = process.env.RESERVATION_SECRET ?? import.meta.env.RESERVATION_SECRET;
	return typeof v === "string" && v.length >= 16 ? v : randomBytes(32).toString("hex");
})();

type Data = Record<string, any>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const entier = (v: unknown, defaut: number, min: number, max: number) => {
	const n = Number(v);
	return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : defaut;
};

// ── Lecture ──────────────────────────────────────────────────────────────────

export async function getReglages() {
	const { entry } = await getEntreeSysteme("reglages_resa", "reglages");
	const d: Data = (entry?.data as Data) ?? {};
	// Textes saisis pour une autre langue (onglet Réglages, site multilingue) : traductions.<code>.<champ>
	const code = langue();
	const tr: Data = code !== LANGUE_DEFAUT && d.traductions && typeof d.traductions === "object" ? ((d.traductions as Data)[code] ?? {}) : {};
	/** Texte dans la langue de la page ; en langue étrangère sans traduction : vide (texte par défaut traduit) ou le texte français */
	const texte = (champ: string, garderFrancais = false) => str(tr[champ]) || (code === LANGUE_DEFAUT || garderFrancais ? str(d[champ]) : "");
	const lieux = Array.isArray(d.lieux) ? d.lieux.map((l: unknown) => LIEUX[str(l)]).filter(Boolean) : ["salon" as const];
	return {
		ouvert: d.ouvert !== false,
		titre: texte("titre_formulaire"),
		confirmationAuto: d.confirmation_auto === true,
		lieux: lieux as AppointmentMode[],
		horaires: d.horaires,
		exceptions: versExceptions(d.exceptions),
		delaiMin: entier(d.delai_min, 0, 0, 365),
		delaiMax: Math.max(1, entier(d.delai_max, 90, 1, 730)),
		messageConfirmee: texte("message_confirmee") || t("Votre réservation est confirmée."),
		messageAttente: texte("message_attente") || t("Votre demande a bien été reçue. Nous vous confirmons le rendez-vous par e-mail au plus vite."),
		emailNotification: str(d.email_notification),
		prenomNom: d.prenom_nom === true,
		messageLibelle: texte("message_libelle"),
		messageAide: texte("message_aide"),
		lieuAffiche: texte("lieu_affiche", true),
		adresseExacte: str(d.adresse_exacte),
		infosPratiques: texte("infos_pratiques").split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
		mode: MODES[str(d.mode)] ?? "agenda",
		webhook: str(d.webhook_demande),
		calcom: lienCalcom(d.calcom_lien),
		calcomDansLaPage: !str(d.calcom_affichage).startsWith("Dans une fenêtre"),
		calcomBouton: texte("calcom_bouton"),
	};
}
export type Reglages = Awaited<ReturnType<typeof getReglages>>;

export type Prestation = {
	id: string;
	titre: string;
	description: string;
	/** Nom dans la langue par défaut (fiche de réservation, e-mails à l'entreprise) */
	titreDefaut: string;
	accroche: string;
	/** Valeur image EmDash (vignette) */
	image: Record<string, any> | null;
	/** Paiement en ligne (Stripe) : mode, montant à payer en centimes (null = pas de paiement en ligne) */
	paiement: ModePaiement;
	aPayer: number | null;
	duree: number;
	places: number;
	prix: string;
	prixMontant: number | null;
	disponibilites: PayloadBookingAvailability[];
	exceptions: PayloadBookingException[];
};

/** Prestations publiées (dans l'ordre choisi), avec leurs horaires et jours particuliers */
export async function getPrestations(reglages?: Reglages): Promise<Prestation[]> {
	const r = reglages ?? (await getReglages());
	// Fiches dans la langue de la page ; identifiant commun à toutes les langues : celui de la fiche d'origine
	const [{ entries }, { entries: parDefaut }] = await Promise.all([
		getCollectionTraduite("prestations_resa", { status: "published", limit: 200 }),
		getCollectionSysteme("prestations_resa", { status: "published", limit: 200 }),
	]);
	const titresDefaut = new Map((parDefaut as any[]).map((e) => [String(e.data?.translationGroup || e.data?.id || e.id), str(e.data?.title)]));
	return (entries as any[])
		.map((e) => {
			const d: Data = e.data ?? {};
			const id = String(d.translationGroup || d.id || e.id);
			const propres = versDisponibilites(id, d.horaires);
			return {
				ordre: Number.isFinite(Number(d.ordre)) && d.ordre !== null ? Number(d.ordre) : 999,
				id,
				titre: str(d.title),
				titreDefaut: titresDefaut.get(id) || str(d.title),
				description: str(d.description),
				accroche: str(d.accroche),
				image: d.image && typeof d.image === "object" ? d.image : null,
				duree: entier(d.duree, 60, 5, 720),
				places: entier(d.places, 1, 1, 500),
				prix: prixTexte(d.prix_type, d.prix_montant),
				prixMontant: prixNombre(d.prix_type, d.prix_montant),
				paiement: modePaiement(d.paiement),
				// Paiement en ligne : module « paiement » allumé et clés Stripe dans le .env
				aPayer: paiementActif() ? montantEnLigne({ mode: modePaiement(d.paiement), prixType: d.prix_type, prix: d.prix_montant, acompte: d.acompte }) : null,
				disponibilites: propres.length ? propres : versDisponibilites(id, r.horaires),
				exceptions: fusionnerExceptions(versExceptions(d.exceptions), r.exceptions),
			};
		})
		.filter((p) => p.titre)
		.sort((a, b) => a.ordre - b.ordre || a.titre.localeCompare(b.titre, locale()))
		.map(({ ordre, ...p }) => p);
}

const STATUT_VERS_CODE: Record<string, PayloadBookingReservation["status"]> = {
	[STATUTS.attente]: "pending",
	[STATUTS.confirmee]: "confirmed",
	[STATUTS.annulee]: "cancelled",
	[STATUTS.paiement]: "pending_payment",
};

/** Réservations d'une prestation à une date (annulées comprises : le calcul les ignore) */
async function getReservationsDuJour(prestation: string, date: string): Promise<PayloadBookingReservation[]> {
	const { entries } = await getCollectionSysteme("reservations", {
		status: "published",
		limit: 2000,
		where: { prestation, date },
	});
	return (entries as any[]).map((e) => {
		const d: Data = e.data ?? {};
		return {
			id: String(d.id ?? e.id),
			service: prestation,
			serviceName: str(d.prestation_nom),
			date: str(d.date),
			startTime: str(d.heure),
			// Une demande (mode Demande) n'a pas de place : elle ne bloque pas le créneau
			seatNumber: Number(d.place) || null,
			name: str(d.nom),
			email: str(d.email),
			phone: str(d.telephone),
			consent: true,
			// Paiement en attente : la place est gardée le temps de la page de paiement Stripe, pas plus
			status:
				str(d.statut) === STATUTS.paiement && d.createdAt && Date.now() - Date.parse(String(d.createdAt)) > DELAI_PLACE_GARDEE_MS
					? "cancelled"
					: (STATUT_VERS_CODE[str(d.statut)] ?? "pending"),
		};
	});
}

/** Créneaux libres d'une prestation à une date + jeton à renvoyer avec la réservation */
export async function getCreneaux(prestationId: string, date: string) {
	const reglages = await getReglages();
	if (!reglages.ouvert || reglages.mode === "calcom") return { erreur: t("Les réservations en ligne sont fermées pour le moment."), statut: 503 } as const;
	if (!isValidISODate(date) || !isWithinBookingRange({ date, timeZone: FUSEAU, minDelayDays: reglages.delaiMin, maxAdvanceDays: reglages.delaiMax }))
		return { erreur: t("Cette date est hors de la période de réservation."), statut: 400 } as const;
	const prestation = (await getPrestations(reglages)).find((p) => p.id === prestationId);
	if (!prestation) return { erreur: t("Prestation indisponible."), statut: 404 } as const;
	// Mode Demande : tous les créneaux des horaires d'ouverture (les places ne sont pas comptées)
	const slots = creneauxLibres(prestation, date, reglages.mode === "demande" ? [] : await getReservationsDuJour(prestation.id, date));
	return { slots, reservationToken: createReservationToken(prestation.id, date, Date.now(), SECRET) } as const;
}

function creneauxLibres(p: Prestation, date: string, reservations: PayloadBookingReservation[]): AvailableSlot[] {
	return calculateAvailableSlots({
		date,
		durationMinutes: p.duree,
		capacityPerSlot: p.places,
		availability: p.disponibilites,
		exceptions: p.exceptions,
		reservations,
		timeZone: FUSEAU,
	});
}

// ── Réservation ──────────────────────────────────────────────────────────────

/** Une seule réservation enregistrée à la fois : deux visiteurs ne peuvent pas prendre la même place */
let file: Promise<unknown> = Promise.resolve();
function enFile<T>(travail: () => Promise<T>): Promise<T> {
	const suite = file.then(travail, travail);
	file = suite.catch(() => undefined);
	return suite;
}

type Reponse = { statut: number; corps: Record<string, unknown> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIBELLES_LIEUX = APPOINTMENT_MODE_LABELS;

/** POST du formulaire (même contrat que l'API du projet laforge-booking) */
export async function reserver(locals: { emdash?: any }, corps: Data, origine: string): Promise<Reponse> {
	const erreur = (statut: number, message: string, plus: Data = {}): Reponse => ({ statut, corps: { error: message, ...plus } });
	const reglages = await getReglages();
	if (!reglages.ouvert) return erreur(503, t("Les réservations en ligne sont fermées pour le moment."));
	if (reglages.mode === "demande") return demander(locals, { ...corps, slot: corps.slot ?? corps.startTime }, origine);
	if (reglages.mode !== "agenda") return erreur(404, t("Page introuvable."));

	// Champ piège rempli : on répond comme si tout allait bien, sans rien enregistrer
	if (str(corps.honeypot)) return { statut: 201, corps: { status: "pending", message: reglages.messageAttente } };

	const prestationId = str(corps.service);
	const date = str(corps.date);
	const startTime = str(corps.startTime);
	const requestToken = str(corps.requestToken);
	if (!UUID.test(requestToken)) return erreur(400, t("Demande invalide. Rechargez la page."));
	if (!isValidReservationToken({ token: str(corps.reservationToken), serviceId: prestationId, date, secret: SECRET }))
		return erreur(400, t("Le formulaire a expiré. Choisissez à nouveau un créneau."), { code: "BOOKING_TOKEN_INVALID" });

	const valeurs: FormValues = {
		name: str(corps.name).slice(0, 120),
		email: str(corps.email).toLowerCase().slice(0, 200),
		phone: str(corps.phone).slice(0, 40),
		message: str(corps.message).slice(0, 2000),
		consent: corps.consent === true,
		extra: {},
		appointmentMode: reglages.lieux.length === 1 ? reglages.lieux[0] : (str(corps.appointmentMode) as AppointmentMode),
		appointmentAddress: str(corps.appointmentAddress).slice(0, 500),
	};
	const fautes = validate(valeurs, [], reglages.lieux);
	if (Object.keys(fautes).length) return erreur(400, Object.values(fautes)[0]);
	if (!isWithinBookingRange({ date, timeZone: FUSEAU, minDelayDays: reglages.delaiMin, maxAdvanceDays: reglages.delaiMax }))
		return erreur(400, t("Cette date est hors de la période de réservation."));
	const prestation = (await getPrestations(reglages)).find((p) => p.id === prestationId);
	if (!prestation) return erreur(404, t("Prestation indisponible."));

	const lieu = reglages.lieux.length ? (valeurs.appointmentMode as AppointmentMode) : null;
	const aPayer = prestation.aPayer;
	const statut = aPayer ? STATUTS.paiement : reglages.confirmationAuto ? STATUTS.confirmee : STATUTS.attente;
	const message = statut === STATUTS.confirmee ? reglages.messageConfirmee : reglages.messageAttente;

	let ficheId = "";
	const resultat = await enFile(async (): Promise<Reponse | "creee"> => {
		// Même demande envoyée deux fois (double clic, réseau coupé) : on ne crée pas de doublon
		const { entry: existante } = await getEntreeSysteme("reservations", requestToken);
		if (existante) {
			const d: Data = existante.data ?? {};
			ficheId = String(d.id ?? existante.id);
			if (str(d.statut) === STATUTS.paiement && aPayer) return "creee"; // nouvelle page de paiement pour la même demande
			return { statut: 200, corps: { id: requestToken, status: STATUT_VERS_CODE[str(d.statut)] ?? "pending", message } };
		}
		const reservations = await getReservationsDuJour(prestation.id, date);
		if (!creneauxLibres(prestation, date, reservations).some((s) => s.startTime === startTime))
			return erreur(409, t("Ce créneau vient d'être pris. Choisissez-en un autre."));
		const prises = new Set(
			reservations
				.filter((r) => r.status !== "cancelled" && appointmentsOverlap(r.startTime, startTime, prestation.duree))
				.map((r) => r.seatNumber),
		);
		let place = 1;
		while (prises.has(place)) place += 1;
		if (place > prestation.places) return erreur(409, t("Ce créneau vient d'être pris. Choisissez-en un autre."));

		const res = await emdashServeur(locals).handleContentCreate("reservations", {
			slug: requestToken,
			status: "published",
			data: {
				title: `${date.split("-").reverse().join("/")} ${startTime} · ${valeurs.name} · ${prestation.titreDefaut}`,
				statut,
				nom: valeurs.name,
				email: valeurs.email,
				telephone: valeurs.phone,
				prestation_nom: prestation.titreDefaut,
				langue: langue(),
				date,
				heure: startTime,
				lieu: lieu ? LIBELLES_LIEUX[lieu] : "",
				adresse: lieu === "domicile" ? valeurs.appointmentAddress : "",
				message: valeurs.message,
				prestation: prestation.id,
				place,
			},
		});
		if (!res?.success) {
			console.error("[reservation] réservation non enregistrée :", res?.error);
			return erreur(500, t("La réservation n'a pas pu être enregistrée."));
		}
		ficheId = String(res.data?.item?.id ?? res.data?.id ?? "");
		return "creee";
	});
	if (resultat !== "creee") return resultat;

	// Paiement en ligne : page de paiement Stripe ; les e-mails partent quand le paiement est reçu
	if (aPayer) return ouvrirPaiement(locals, { cle: requestToken, ficheId, prestation, date, heure: startTime, valeurs, aPayer, origine });

	await prevenir(locals, { prestation, date, heure: startTime, valeurs, lieu, statut, message, reglages, origine, cle: requestToken });
	return {
		statut: 201,
		corps: { id: requestToken, status: statut === STATUTS.confirmee ? "confirmed" : "pending", message, calendar: cheminAgenda(requestToken) },
	};
}

// ── Paiement en ligne (Stripe) ───────────────────────────────────────────────

async function ficheReservation(cle: string) {
	const { entry } = await getEntreeSysteme("reservations", cle);
	return entry ? { id: String((entry.data as Data)?.id ?? entry.id), d: (entry.data ?? {}) as Data } : null;
}

/** Crée la page de paiement Stripe (30 min) et la note sur la réservation */
async function ouvrirPaiement(
	locals: { emdash?: any },
	r: { cle: string; ficheId: string; prestation: Prestation; date: string; heure: string; valeurs: FormValues; aPayer: number; origine: string },
): Promise<Reponse> {
	const retour = (etat: string) => new URL(`${lien("/reservation")}?paiement=${etat}&r=${r.cle}`, r.origine).href;
	const acompte = r.prestation.paiement === "acompte";
	try {
		const session = await stripe().checkout.sessions.create(
			{
				mode: "payment",
				customer_email: r.valeurs.email,
				locale: langue() === "fr" ? "fr" : "auto",
				line_items: [
					{
						quantity: 1,
						price_data: {
							currency: "eur",
							unit_amount: r.aPayer,
							product_data: {
								name: acompte ? t("Acompte — {prestation}", { prestation: r.prestation.titre }) : r.prestation.titre,
								description: t("{date} à {heure}", { date: dateLongue(r.date), heure: locale().startsWith("fr") ? r.heure.replace(":", "h") : r.heure }),
							},
						},
					},
				],
				metadata: { reservation: r.cle },
				payment_intent_data: { metadata: { reservation: r.cle } },
				expires_at: Math.floor(Date.now() / 1000) + DUREE_PAIEMENT_S,
				success_url: `${retour("ok")}&session={CHECKOUT_SESSION_ID}`,
				cancel_url: retour("annule"),
			},
			{ idempotencyKey: `reservation-${r.cle}-${Math.floor(Date.now() / (DUREE_PAIEMENT_S * 1000))}` },
		);
		// (identifiant connu dès la création : relire la fiche ici rendrait la lecture mise en cache, vide)
		if (r.ficheId) await emdashServeur(locals).handleContentUpdate("reservations", r.ficheId, { data: { stripe_session: session.id } });
		if (!session.url) throw new Error("Stripe n'a pas donné de page de paiement");
		return { statut: 201, corps: { id: r.cle, status: "pending_payment", checkoutUrl: session.url } };
	} catch (err) {
		console.error("[reservation] page de paiement non créée :", (err as Error)?.message ?? err);
		if (r.ficheId) await emdashServeur(locals).handleContentUpdate("reservations", r.ficheId, { data: { statut: STATUTS.annulee } });
		return { statut: 502, corps: { error: t("Le paiement en ligne est indisponible pour le moment. Réessayez plus tard ou contactez-nous.") } };
	}
}

const paiementsTraites = new Set<string>();

/**
 * Paiement reçu (webhook Stripe ou retour du visiteur) : réservation confirmée, e-mails envoyés.
 * Une seule fois, même si Stripe et le retour du visiteur arrivent en même temps.
 */
export async function paiementRecu(locals: { emdash?: any }, session: { id: string; payment_status?: string | null; amount_total?: number | null; payment_intent?: unknown; metadata?: Record<string, string> | null }, origine: string) {
	const cle = session.metadata?.reservation ?? "";
	if (!UUID.test(cle) || session.payment_status !== "paid") return false;
	const confirmee = await enFile(async () => {
		// Déjà traité par ce serveur (le webhook et le retour du visiteur arrivent souvent ensemble ;
		// la lecture de la fiche peut dater du début de la requête)
		if (paiementsTraites.has(session.id)) return null;
		const fiche = await ficheReservation(cle);
		if (!fiche || str(fiche.d.statut) !== STATUTS.paiement || (fiche.d.stripe_session && fiche.d.stripe_session !== session.id)) return null;
		paiementsTraites.add(session.id);
		const prestation = (await getPrestations()).find((p) => p.id === str(fiche.d.prestation));
		const montant = Number(session.amount_total) || 0;
		await emdashServeur(locals).handleContentUpdate("reservations", fiche.id, {
			data: {
				statut: STATUTS.confirmee,
				paiement: prestation?.paiement === "acompte" ? "Acompte payé" : "Payé",
				montant_paye: montant / 100,
				stripe_session: session.id,
				stripe_paiement: typeof session.payment_intent === "string" ? session.payment_intent : ((session.payment_intent as { id?: string })?.id ?? ""),
			},
		});
		return { fiche, prestation, montant };
	});
	// Journal des paiements (rubrique Paiements du module paiement)
	if (confirmee) {
		await enregistrerPaiement(locals, {
			reference: session.id,
			type: "Réservation",
			statut: "Payé",
			produit: `${confirmee.prestation?.paiement === "acompte" ? "Acompte — " : ""}${str(confirmee.fiche.d.prestation_nom)} (${str(confirmee.fiche.d.date).split("-").reverse().join("/")} ${str(confirmee.fiche.d.heure)})`,
			montant: confirmee.montant,
			nom: str(confirmee.fiche.d.nom),
			email: str(confirmee.fiche.d.email),
			telephone: str(confirmee.fiche.d.telephone),
			stripe_paiement: typeof session.payment_intent === "string" ? session.payment_intent : "",
			lien: cle,
		});
	}
	if (!confirmee?.prestation) return Boolean(confirmee);
	// E-mails dans la langue du visiteur
	const { fiche, prestation, montant } = confirmee;
	const code = LANGUES.includes(str(fiche.d.langue)) ? str(fiche.d.langue) : LANGUE_DEFAUT;
	await avecContexte({ langue: code, chemin: "/reservation" }, async () => {
		const reglages = await getReglages();
		const p = (await getPrestations(reglages)).find((x) => x.id === prestation.id) ?? prestation;
		const lieu = (Object.entries(LIBELLES_LIEUX).find(([, l]) => l === str(fiche.d.lieu))?.[0] as AppointmentMode) ?? null;
		await prevenir(locals, {
			prestation: p,
			date: str(fiche.d.date),
			heure: str(fiche.d.heure),
			valeurs: {
				name: str(fiche.d.nom), email: str(fiche.d.email), phone: str(fiche.d.telephone), message: str(fiche.d.message),
				consent: true, extra: {}, appointmentMode: lieu ?? "", appointmentAddress: str(fiche.d.adresse),
			},
			lieu,
			statut: STATUTS.confirmee,
			message: reglages.messageConfirmee,
			reglages,
			origine,
			cle,
			paye: { montant, acompte: prestation.paiement === "acompte" },
		});
	});
	return true;
}

/** Page de paiement abandonnée ou expirée : la place est libérée (seulement si le paiement n'a pas eu lieu) */
export async function paiementAbandonne(locals: { emdash?: any }, cle: string) {
	if (!UUID.test(cle)) return false;
	return enFile(async () => {
		const fiche = await ficheReservation(cle);
		if (!fiche || str(fiche.d.statut) !== STATUTS.paiement) return false;
		const sessionId = str(fiche.d.stripe_session);
		if (sessionId) {
			try {
				const session = await stripe().checkout.sessions.retrieve(sessionId);
				if (session.payment_status === "paid") return false; // payé entre-temps : le webhook confirme
				if (session.status === "open") await stripe().checkout.sessions.expire(sessionId);
			} catch (err) {
				console.warn("[reservation] session Stripe non vérifiée :", (err as Error)?.message ?? err);
			}
		}
		await emdashServeur(locals).handleContentUpdate("reservations", fiche.id, { data: { statut: STATUTS.annulee, paiement: "Non payé" } });
		return true;
	});
}

/** Retour du visiteur depuis Stripe (?paiement=ok|annule&r=<clé>) : état à afficher sur la page */
export async function retourPaiement(locals: { emdash?: any }, etat: string | null, cle: string | null, sessionId: string | null, origine: string) {
	if (!etat || !cle || !UUID.test(cle) || !stripeConfigure()) return null;
	if (etat === "annule") {
		await paiementAbandonne(locals, cle);
		return "annule" as const;
	}
	if (etat !== "ok") return null;
	const fiche = await ficheReservation(cle);
	if (!fiche) return null;
	if (str(fiche.d.statut) === STATUTS.confirmee) return "paye" as const;
	// Le webhook n'est peut-être pas encore arrivé : on demande à Stripe
	const id = sessionId && /^cs_[\w]+$/.test(sessionId) ? sessionId : str(fiche.d.stripe_session);
	if (!id) return "en-cours" as const;
	try {
		const session = await stripe().checkout.sessions.retrieve(id);
		if (session.metadata?.reservation !== cle) return null;
		if (await paiementRecu(locals, session, origine)) return "paye" as const;
	} catch (err) {
		console.warn("[reservation] retour de paiement non vérifié :", (err as Error)?.message ?? err);
	}
	return "en-cours" as const;
}

// ── Mode Demande ─────────────────────────────────────────────────────────────

/** Mode Demande : tous les créneaux des horaires d'ouverture de ce jour (les places ne sont pas comptées) */
export async function getCreneauxDemande(prestationId: string, date: string) {
	const reglages = await getReglages();
	if (!reglages.ouvert || reglages.mode !== "demande") return { erreur: t("Les réservations en ligne sont fermées pour le moment."), statut: 503 } as const;
	if (!isValidISODate(date) || !isWithinBookingRange({ date, timeZone: FUSEAU, minDelayDays: reglages.delaiMin, maxAdvanceDays: reglages.delaiMax }))
		return { erreur: t("Cette date est hors de la période de réservation."), statut: 400 } as const;
	const prestation = (await getPrestations(reglages)).find((p) => p.id === prestationId);
	if (!prestation) return { erreur: t("Prestation indisponible."), statut: 404 } as const;
	return { slots: creneauxLibres(prestation, date, []).map(({ startTime }) => ({ startTime })) } as const;
}

/** POST du formulaire en mode Demande (même contenu que la demande envoyée au webhook dans son projet) */
export async function demander(locals: { emdash?: any }, corps: Data, origine: string): Promise<Reponse> {
	const erreur = (statut: number, message: string): Reponse => ({ statut, corps: { error: message } });
	const reglages = await getReglages();
	if (!reglages.ouvert || reglages.mode !== "demande") return erreur(503, t("Les réservations en ligne sont fermées pour le moment."));

	const requestToken = str(corps.requestToken);
	const date = str(corps.date);
	const heureChoisie = str(corps.slot);
	if (!UUID.test(requestToken)) return erreur(400, t("Demande invalide. Rechargez la page."));
	const valeurs: FormValues = {
		name: str(corps.name).slice(0, 120),
		email: str(corps.email).toLowerCase().slice(0, 200),
		phone: str(corps.phone).slice(0, 40),
		message: str(corps.message).slice(0, 2000),
		consent: corps.consent === true,
		extra: {},
		appointmentMode: reglages.lieux.length === 1 ? reglages.lieux[0] : (str(corps.appointmentMode) as AppointmentMode),
		appointmentAddress: str(corps.appointmentAddress).slice(0, 500),
	};
	const fautes = validate(valeurs, [], reglages.lieux);
	if (Object.keys(fautes).length) return erreur(400, Object.values(fautes)[0]);
	const prestation = (await getPrestations(reglages)).find((p) => p.id === str(corps.service));
	if (!prestation) return erreur(404, t("Prestation indisponible."));
	if (!isWithinBookingRange({ date, timeZone: FUSEAU, minDelayDays: reglages.delaiMin, maxAdvanceDays: reglages.delaiMax }))
		return erreur(400, t("Cette date est hors de la période de réservation."));
	if (!creneauxLibres(prestation, date, []).some((c) => c.startTime === heureChoisie))
		return erreur(409, t("Ce créneau n'est pas proposé ce jour-là. Choisissez-en un autre."));

	const lieu = reglages.lieux.length ? (valeurs.appointmentMode as AppointmentMode) : null;
	const resultat = await enFile(async (): Promise<Reponse | "creee"> => {
		const { entry: existante } = await getEntreeSysteme("reservations", requestToken);
		if (existante) return { statut: 200, corps: { ok: true, id: requestToken, status: "pending", message: reglages.messageAttente } };
		const res = await emdashServeur(locals).handleContentCreate("reservations", {
			slug: requestToken,
			status: "published",
			data: {
				title: `Demande · ${date.split("-").reverse().join("/")} ${heureChoisie} · ${valeurs.name} · ${prestation.titreDefaut}`,
				statut: STATUTS.attente,
				nom: valeurs.name,
				email: valeurs.email,
				telephone: valeurs.phone,
				prestation_nom: prestation.titreDefaut,
				langue: langue(),
				date,
				heure: heureChoisie,
				lieu: lieu ? LIBELLES_LIEUX[lieu] : "",
				adresse: lieu === "domicile" ? valeurs.appointmentAddress : "",
				message: valeurs.message,
				prestation: prestation.id,
			},
		});
		if (!res?.success) {
			console.error("[reservation] demande non enregistrée :", res?.error);
			return erreur(500, t("La demande n'a pas pu être enregistrée."));
		}
		return "creee";
	});
	if (resultat !== "creee") return resultat;

	if (reglages.webhook) {
		await envoyerWebhook(reglages.webhook, requestToken, {
			site: new URL(origine).hostname,
			service: prestation.id,
			serviceName: prestation.titre,
			date,
			slot: heureChoisie,
			name: valeurs.name,
			email: valeurs.email,
			phone: valeurs.phone,
			message: valeurs.message,
			appointmentMode: lieu ?? "",
			appointmentAddress: lieu === "domicile" ? valeurs.appointmentAddress : "",
			extra: {},
			consent: true,
			submittedAt: new Date().toISOString(),
		});
	}
	await prevenir(locals, {
		prestation,
		date,
		heure: heureChoisie,
		valeurs,
		lieu,
		statut: STATUTS.attente,
		message: reglages.messageAttente,
		reglages,
		origine,
		demande: true,
		cle: requestToken,
	});
	return { statut: 201, corps: { ok: true, id: requestToken, status: "pending", message: reglages.messageAttente } };
}

/**
 * Envoie la demande à l'outil du client (Zapier, Make, CRM…) — repris de son projet :
 * HTTPS obligatoire (sauf localhost en développement), en-tête Idempotency-Key, 10 s maximum.
 * Un échec n'empêche pas la demande : elle est dans l'admin et l'entreprise reçoit l'e-mail.
 */
export async function envoyerWebhook(adresse: string, cle: string, contenu: Record<string, unknown>) {
	try {
		const url = new URL(adresse);
		const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
		if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error("l'adresse du webhook doit commencer par https://");
		const reponse = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json", "Idempotency-Key": cle },
			body: JSON.stringify(contenu),
			signal: AbortSignal.timeout(10_000),
		});
		if (!reponse.ok) throw new Error(`le webhook a répondu HTTP ${reponse.status}`);
		return true;
	} catch (err) {
		console.error("[reservation] demande non transmise au webhook :", (err as Error)?.message ?? err);
		return false;
	}
}

// ── Lieu et agenda ───────────────────────────────────────────────────────────

/** Lien du fichier .ics d'une réservation (identifiant secret : la clé de la réservation) */
export const cheminAgenda = (cle: string) => `/reservation/api/agenda/${cle}.ics`;

/**
 * Lieu d'un rendez-vous, tel qu'on le donne au visiteur :
 * à domicile → son adresse ; confirmé → l'adresse exacte (réglages) ; sinon le lieu affiché.
 */
export function lieuDuRendezVous(
	reglages: Pick<Reglages, "adresseExacte" | "lieuAffiche">,
	r: { confirmee: boolean; mode: AppointmentMode | null; adresseVisiteur?: string },
	code = langue(),
) {
	const libelle = (m: AppointmentMode) => t(LIBELLES_LIEUX[m], undefined, code);
	if (r.mode === "domicile") return `${libelle("domicile")}${r.adresseVisiteur ? ` : ${r.adresseVisiteur}` : ""}`;
	if (r.mode === "visio") return libelle("visio");
	if (r.confirmee && reglages.adresseExacte) return reglages.adresseExacte.replace(/\s*\r?\n\s*/g, ", ");
	return reglages.lieuAffiche || (r.mode ? libelle(r.mode) : "");
}

/** Fichier .ics d'une réservation (null si introuvable) */
export async function agendaReservation(cle: string, origine: string) {
	if (!UUID.test(cle)) return null;
	const { entry } = await getEntreeSysteme("reservations", cle);
	if (!entry) return null;
	const d: Data = entry.data ?? {};
	const reglages = await getReglages();
	const prestation = (await getPrestations(reglages)).find((p) => p.id === str(d.prestation));
	const infos = await getInfos();
	const statut = str(d.statut);
	const mode = (Object.entries(LIBELLES_LIEUX).find(([, l]) => l === str(d.lieu))?.[0] as AppointmentMode) ?? null;
	const nomSite = infos.nomCommercial || new URL(origine).host;
	return icsReservation({
		uid: `${cle}@${new URL(origine).host}`,
		date: str(d.date),
		heure: str(d.heure),
		duree: prestation?.duree ?? 60,
		titre: `${str(d.prestation_nom)} — ${nomSite}`,
		lieu: lieuDuRendezVous(reglages, { confirmee: statut === STATUTS.confirmee, mode, adresseVisiteur: str(d.adresse) }),
		description: statut === STATUTS.attente ? "En attente de confirmation." : infos.telephone ? `Un empêchement ? ${infos.telephone}` : "",
		organisateur: nomSite,
		annulee: statut === STATUTS.annulee,
	});
}

// ── E-mails ──────────────────────────────────────────────────────────────────

export function dateLongue(date: string, code = locale()) {
	return new Intl.DateTimeFormat(code, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
		new Date(`${date}T00:00:00Z`),
	);
}

async function envoyer(locals: { emdash?: any }, message: { to: string; subject: string; text: string; replyTo?: string }) {
	const email = emdashServeur(locals).email;
	if (!email || (typeof email.isAvailable === "function" && !email.isAvailable())) {
		console.warn("[reservation] envoi d'e-mails non configuré : e-mail non envoyé à", message.to);
		return false;
	}
	try {
		await email.send(message, "reservation");
		return true;
	} catch (err) {
		console.error("[reservation] e-mail non envoyé :", err);
		return false;
	}
}

async function prevenir(
	locals: { emdash?: any },
	r: {
		prestation: Prestation;
		date: string;
		heure: string;
		valeurs: FormValues;
		lieu: AppointmentMode | null;
		statut: string;
		message: string;
		reglages: Reglages;
		origine: string;
		/** mode Demande : le créneau n'est pas bloqué, l'entreprise doit vérifier son agenda */
		demande?: boolean;
		/** identifiant de la réservation (lien « Ajouter à mon agenda ») */
		cle: string;
		/** paiement en ligne reçu (centimes) */
		paye?: { montant: number; acompte: boolean };
	},
) {
	const infos = await getInfos();
	const nomSite = infos.nomCommercial || new URL(r.origine).host;
	const quand = `${dateLongue(r.date, "fr-FR")} à ${r.heure.replace(":", "h")}`;
	const confirmee = r.statut === STATUTS.confirmee;
	const lieu = lieuDuRendezVous(r.reglages, { confirmee, mode: r.lieu, adresseVisiteur: r.valeurs.appointmentAddress });
	const lieuEntreprise = lieuDuRendezVous(r.reglages, { confirmee: true, mode: r.lieu, adresseVisiteur: r.valeurs.appointmentAddress }, LANGUE_DEFAUT);
	const agenda = new URL(cheminAgenda(r.cle), r.origine).href;

	const h = locale().startsWith("fr") ? r.heure.replace(":", "h") : r.heure;
	await envoyer(locals, {
		to: r.valeurs.email,
		replyTo: infos.email || undefined,
		subject: confirmee
			? t("Réservation confirmée : {prestation}", { prestation: r.prestation.titre })
			: t("Demande de réservation reçue : {prestation}", { prestation: r.prestation.titre }),
		text: [
			t("Bonjour {nom},", { nom: r.valeurs.name }),
			"",
			// Pas le message de l'écran de confirmation (réglage « Message quand… », qui peut annoncer un e-mail)
			confirmee ? t("Votre réservation est confirmée.") : t("Votre demande a bien été reçue. Nous vous confirmons le rendez-vous par e-mail au plus vite."),
			marqueEmail(confirmee ? "reservation-confirmee" : "reservation-recue", langue()),
			"",
			`${r.prestation.titre} — ${t("{date} à {heure}", { date: dateLongue(r.date), heure: h })}`,
			...(lieu ? [t("Lieu : {lieu}", { lieu })] : []),
			...(!confirmee && r.reglages.adresseExacte && r.lieu !== "domicile" ? [t("L'adresse exacte vous sera envoyée avec la confirmation.")] : []),
			...(r.prestation.prix ? [t("Prix : {prix}", { prix: r.prestation.prix })] : []),
			...(r.paye
				? [r.paye.acompte ? t("Acompte payé en ligne : {montant}", { montant: euros(r.paye.montant, locale()) }) : t("Payé en ligne : {montant}", { montant: euros(r.paye.montant, locale()) })]
				: []),
			...r.reglages.infosPratiques,
			...(confirmee ? ["", t("Ajouter à mon agenda : {lien}", { lien: agenda })] : []),
			"",
			infos.telephone
				? t("Pour modifier ou annuler, répondez simplement à cet e-mail ou appelez-nous au {tel}.", { tel: infos.telephone })
				: t("Pour modifier ou annuler, répondez simplement à cet e-mail."),
			"",
			nomSite,
		].join("\n"),
	});

	const destinataire = r.reglages.emailNotification || infos.email;
	if (!destinataire) return;
	await envoyer(locals, {
		to: destinataire,
		replyTo: r.valeurs.email,
		subject: `${confirmee ? "Nouvelle réservation" : r.demande ? "Demande de rendez-vous" : "Réservation à confirmer"} : ${r.prestation.titreDefaut}, ${quand}`,
		text: [
			r.demande
				? "Nouvelle demande de rendez-vous : le créneau n'est pas bloqué, vérifiez qu'il est libre dans votre agenda. Puis, dans l'admin › Réservations › Gestion des réservations › À valider, cliquez sur Confirmer ou Annuler (le client reçoit un e-mail)."
				: r.paye
				? "Nouvelle réservation, payée en ligne et confirmée."
				: confirmee
				? "Nouvelle réservation, confirmée automatiquement."
				: "Nouvelle demande de réservation, en attente de votre réponse : dans l'admin › Réservations › Gestion des réservations › À valider, cliquez sur Confirmer ou Annuler (le client reçoit un e-mail).",
			"",
			`${r.prestation.titreDefaut} — ${quand}`,
			...(lieuEntreprise ? [`Lieu : ${lieuEntreprise}`] : []),
			...(r.paye ? [`${r.paye.acompte ? "Acompte payé en ligne" : "Payé en ligne"} : ${euros(r.paye.montant)}`] : []),
			...(langue() !== LANGUE_DEFAUT ? [`Langue du client : ${langue().toUpperCase()} (répondez-lui dans sa langue)`] : []),
			"",
			r.valeurs.name,
			r.valeurs.email,
			r.valeurs.phone,
			...(r.valeurs.message ? ["", r.valeurs.message] : []),
			"",
			`Gestion des réservations : ${new URL("/_emdash/admin/plugins/forge-reservation/", r.origine).href}`,
		].join("\n"),
	});
}

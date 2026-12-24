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
	calculateAvailableSlots,
	createReservationToken,
	isValidISODate,
	isValidReservationToken,
	isWithinBookingRange,
	seatsTaken,
	type AvailableSlot,
} from "./logique/slot-utils";
import type {
	PayloadBookingAvailability,
	PayloadBookingException,
	PayloadBookingReservation,
} from "./logique/types";
import { CODE_ANNULATION, etatAnnulation, ligneAnnulation, reglesAnnulation, type EtatAnnulation } from "./annulation";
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
		/** Un seul rendez-vous à la fois, toutes prestations confondues (mode Agenda du site) */
		agendaCommun: d.agenda_commun === true,
		/** Minutes libres gardées entre deux rendez-vous (mode Agenda du site) */
		pause: entier(d.pause, 0, 0, 240),
		/** Un départ possible toutes les X minutes (0 = la durée de la prestation) */
		pas: entier(d.pas, 0, 0, 240),
		/** Annulation par le visiteur (lien dans l'e-mail de confirmation), jusqu'à X heures avant */
		annulation: reglesAnnulation(d),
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

/** « Pour qui ? » de l'admin → code ; toute autre valeur = tout le monde (null) */
export type Public = "elle" | "lui";
const PUBLICS: Record<string, Public> = { "Pour elle": "elle", "Pour lui": "lui" };
/** Texte de l'admin, un élément par ligne → liste */
const lignes = (v: unknown) => str(v).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export type Prestation = {
	id: string;
	/** Slug de la fiche : lien direct /reservation?prestation=<slug> */
	slug: string;
	/** À qui s'adresse la prestation (null = tout le monde) */
	public: Public | null;
	ustensiles: string[];
	produits: string[];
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
	// Le public est ajouté au nom : « Massage du dos (pour lui) » se distingue de « Massage du dos (pour elle) » dans l'admin
	const nomComplet = (d: Data) => `${str(d.title)}${PUBLICS[str(d.public)] ? ` (${str(d.public).toLowerCase()})` : ""}`;
	const titresDefaut = new Map((parDefaut as any[]).map((e) => [String(e.data?.translationGroup || e.data?.id || e.id), nomComplet(e.data ?? {})]));
	return (entries as any[])
		.map((e) => {
			const d: Data = e.data ?? {};
			const id = String(d.translationGroup || d.id || e.id);
			const propres = versDisponibilites(id, d.horaires);
			return {
				ordre: Number.isFinite(Number(d.ordre)) && d.ordre !== null ? Number(d.ordre) : 999,
				id,
				slug: String(e.slugDefaut ?? e.id),
				public: PUBLICS[str(d.public)] ?? null,
				ustensiles: lignes(d.ustensiles),
				produits: lignes(d.produits),
				titre: str(d.title),
				titreDefaut: titresDefaut.get(id) || nomComplet(d),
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

/**
 * Réservations d'une prestation à une date (annulées comprises : le calcul les ignore).
 * Agenda commun : celles de toutes les prestations.
 */
async function getReservationsDuJour(prestation: string, date: string, reglages: Reglages): Promise<PayloadBookingReservation[]> {
	const [{ entries }, prestations] = await Promise.all([
		getCollectionSysteme("reservations", {
			status: "published",
			limit: 2000,
			where: reglages.agendaCommun ? { date } : { prestation, date },
		}),
		getPrestations(reglages),
	]);
	const durees = new Map(prestations.map((p) => [p.id, p.duree]));
	return Promise.all((entries as any[]).map(async (e) => {
		const d: Data = e.data ?? {};
		return {
			id: String(d.id ?? e.id),
			service: str(d.prestation),
			serviceName: str(d.prestation_nom),
			date: str(d.date),
			startTime: str(d.heure),
			// Durée notée à la réservation (elle ne change pas si la prestation est modifiée ensuite)
			durationMinutes: Number(d.duree) || durees.get(str(d.prestation)),
			// Une demande (mode Demande) n'a pas de place : elle ne bloque pas le créneau
			seatNumber: Number(d.place) || null,
			name: str(d.nom),
			email: str(d.email),
			phone: str(d.telephone),
			consent: true,
			// Paiement en attente : la place reste bloquée tant que Stripe n'a pas dit que le paiement n'aura pas lieu
			status: str(d.statut) === STATUTS.paiement && !(await placeEncoreGardee(d)) ? "cancelled" : (STATUT_VERS_CODE[str(d.statut)] ?? "pending"),
		};
	}));
}

/** Pages de paiement Stripe déjà vérifiées dont l'état ne changera plus */
const etatsDefinitifs = new Map<string, "payee" | "expiree">();

/**
 * Réservation « Paiement en attente » : sa place est-elle encore bloquée ?
 *  - pendant la page de paiement (30 min + 5 min de marge) : oui, sans rien demander ;
 *  - ensuite, on demande à Stripe : place libérée seulement si la page de paiement a expiré sans
 *    paiement. Payée (notification de Stripe en retard), paiement en cours de validation par la
 *    banque, ou Stripe injoignable : la place reste bloquée (prudence : jamais deux personnes sur une place).
 */
export async function placeEncoreGardee(d: Data, maintenant = Date.now()): Promise<boolean> {
	const creee = Date.parse(String(d.createdAt ?? ""));
	if (!Number.isFinite(creee) || maintenant - creee <= DELAI_PLACE_GARDEE_MS) return true;
	const sessionId = str(d.stripe_session);
	if (!sessionId || !stripeConfigure()) return false; // jamais arrivé jusqu'à la page de paiement
	let etat = etatsDefinitifs.get(sessionId);
	if (!etat) {
		try {
			const session = await stripe().checkout.sessions.retrieve(sessionId);
			if (session.payment_status === "paid" || session.payment_status === "no_payment_required") etat = "payee";
			else if (session.status === "expired") etat = "expiree";
			if (etat) etatsDefinitifs.set(sessionId, etat);
		} catch (err) {
			console.warn("[reservation] paiement en attente non vérifié auprès de Stripe :", (err as Error)?.message ?? err);
		}
	}
	return etat !== "expiree";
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
	const slots = creneauxLibres(prestation, date, reglages.mode === "demande" ? [] : await getReservationsDuJour(prestation.id, date, reglages), reglages);
	return { slots, reservationToken: createReservationToken(prestation.id, date, Date.now(), SECRET) } as const;
}

/** Règles de l'agenda (pause, agenda commun) pour le calcul des places */
const reglesAgenda = (p: Prestation, r: Reglages) => ({ pauseMinutes: r.pause, sharedAgendaFor: r.agendaCommun ? p.id : undefined });

/** Première place libre à cette heure (la place préférée si elle l'est), null si le créneau est complet ou bloqué */
function premierePlace(p: Prestation, heure: string, reservations: PayloadBookingReservation[], reglages: Reglages, preferee = 0): number | null {
	const prises = seatsTaken({ startTime: heure, durationMinutes: p.duree, reservations, ...reglesAgenda(p, reglages) });
	if (!prises) return null;
	if (preferee >= 1 && preferee <= p.places && !prises.has(preferee)) return preferee;
	for (let place = 1; place <= p.places; place++) if (!prises.has(place)) return place;
	return null;
}

function creneauxLibres(p: Prestation, date: string, reservations: PayloadBookingReservation[], reglages: Reglages): AvailableSlot[] {
	return calculateAvailableSlots({
		date,
		durationMinutes: p.duree,
		capacityPerSlot: p.places,
		availability: p.disponibilites,
		exceptions: p.exceptions,
		reservations,
		timeZone: FUSEAU,
		stepMinutes: reglages.pas,
		...reglesAgenda(p, reglages),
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

/** Code secret du lien d'annulation d'une réservation */
const nouveauCode = () => randomBytes(24).toString("base64url");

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
	// Page de paiement Stripe : une seule à la fois par demande (double clic pendant que Stripe répond)
	const ouvrir = (sessionExistante = "") => {
		const enCours = ouverturesEnCours.get(requestToken);
		if (enCours) return enCours;
		const ouverture = ouvrirPaiement(locals, { cle: requestToken, ficheId, prestation, date, heure: startTime, valeurs, aPayer: aPayer!, origine, sessionExistante }).finally(() =>
			ouverturesEnCours.delete(requestToken),
		);
		ouverturesEnCours.set(requestToken, ouverture);
		return ouverture;
	};
	const resultat = await enFile(async (): Promise<Reponse | "creee" | { ouverture: Promise<Reponse> }> => {
		// Même demande envoyée deux fois (double clic, réseau coupé) : on ne crée pas de doublon
		const { entry: existante } = await getEntreeSysteme("reservations", requestToken);
		if (existante) {
			const d: Data = existante.data ?? {};
			ficheId = String(d.id ?? existante.id);
			if (str(d.statut) === STATUTS.paiement && aPayer) {
				// Retour sur le formulaire : même page de paiement si elle est encore ouverte
				if (await placeEncoreGardee(d)) return { ouverture: ouvrir(str(d.stripe_session)) };
				// Page de paiement expirée depuis : la place a pu être reprise entre-temps
				const place = await placeLibre(prestation, ficheId, date, startTime, Number(d.place) || 1, reglages);
				if (place === null) return erreur(409, t("Ce créneau vient d'être pris. Choisissez-en un autre."));
				if (place !== Number(d.place)) await emdashServeur(locals).handleContentUpdate("reservations", ficheId, { data: { place } });
				return { ouverture: ouvrir() };
			}
			return { statut: 200, corps: { id: requestToken, status: STATUT_VERS_CODE[str(d.statut)] ?? "pending", message } };
		}
		const reservations = await getReservationsDuJour(prestation.id, date, reglages);
		if (!creneauxLibres(prestation, date, reservations, reglages).some((s) => s.startTime === startTime))
			return erreur(409, t("Ce créneau vient d'être pris. Choisissez-en un autre."));
		const place = premierePlace(prestation, startTime, reservations, reglages);
		if (place === null) return erreur(409, t("Ce créneau vient d'être pris. Choisissez-en un autre."));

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
				duree: prestation.duree,
				code_annulation: nouveauCode(),
				place,
			},
		});
		if (!res?.success) {
			console.error("[reservation] réservation non enregistrée :", res?.error);
			return erreur(500, t("La réservation n'a pas pu être enregistrée."));
		}
		ficheId = String(res.data?.item?.id ?? res.data?.id ?? "");
		// Paiement en ligne : page de paiement Stripe ; les e-mails partent quand le paiement est reçu
		return aPayer ? { ouverture: ouvrir() } : "creee";
	});
	if (typeof resultat === "object" && "ouverture" in resultat) return resultat.ouverture;
	if (resultat !== "creee") return resultat;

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

const ouverturesEnCours = new Map<string, Promise<Reponse>>();

/**
 * Place libre pour une réservation déjà enregistrée (paiement arrivé tard, page de paiement rouverte) :
 * sa place si personne d'autre ne l'a prise, sinon une autre place libre, sinon null (créneau complet).
 */
async function placeLibre(prestation: Prestation, ficheId: string, date: string, heure: string, placeActuelle: number, reglages: Reglages): Promise<number | null> {
	const autres = (await getReservationsDuJour(prestation.id, date, reglages)).filter((r) => r.id !== ficheId);
	return premierePlace(prestation, heure, autres, reglages, placeActuelle);
}

/** Crée la page de paiement Stripe (30 min) et la note sur la réservation ; reprend celle encore ouverte */
async function ouvrirPaiement(
	locals: { emdash?: any },
	r: { cle: string; ficheId: string; prestation: Prestation; date: string; heure: string; valeurs: FormValues; aPayer: number; origine: string; sessionExistante?: string },
): Promise<Reponse> {
	const retour = (etat: string) => new URL(`${lien("/reservation")}?paiement=${etat}&r=${r.cle}`, r.origine).href;
	const acompte = r.prestation.paiement === "acompte";
	if (r.sessionExistante) {
		try {
			const existante = await stripe().checkout.sessions.retrieve(r.sessionExistante);
			if (existante.payment_status === "paid") return { statut: 200, corps: { id: r.cle, status: "pending_payment", checkoutUrl: `${retour("ok")}&session=${existante.id}` } };
			if (existante.status === "open" && existante.url) return { statut: 200, corps: { id: r.cle, status: "pending_payment", checkoutUrl: existante.url } };
		} catch (err) {
			console.warn("[reservation] page de paiement précédente non vérifiée :", (err as Error)?.message ?? err);
		}
	}
	try {
		// (sans clé d'idempotence maison : la bibliothèque Stripe en met une à ses propres nouvelles tentatives)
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

const idPaiement = (v: unknown) => (typeof v === "string" ? v : ((v as { id?: string } | null)?.id ?? ""));

type SessionPayee = { id: string; payment_status?: string | null; amount_total?: number | null; payment_intent?: unknown; metadata?: Record<string, string> | null };

/**
 * Paiement reçu (webhook Stripe ou retour du visiteur) : réservation confirmée, e-mails envoyés.
 * Une seule fois, même si Stripe et le retour du visiteur arrivent en même temps.
 * Filet de sécurité : si la place n'est plus libre (paiement arrivé après la libération de la place,
 * ou deuxième paiement pour une réservation déjà payée), le paiement est remboursé tout de suite
 * et le visiteur prévenu.
 * Erreur d'enregistrement → exception : le webhook répond 500 et Stripe renverra la notification.
 */
export async function paiementRecu(locals: { emdash?: any }, session: SessionPayee, origine: string) {
	const cle = session.metadata?.reservation ?? "";
	if (!UUID.test(cle) || session.payment_status !== "paid") return false as const;
	const intent = idPaiement(session.payment_intent);
	const montant = Number(session.amount_total) || 0;
	const issue = await enFile(async () => {
		// Déjà traité par ce serveur (le webhook et le retour du visiteur arrivent souvent ensemble ;
		// la lecture de la fiche peut dater du début de la requête)
		if (paiementsTraites.has(session.id)) return null;
		const fiche = await ficheReservation(cle);
		if (!fiche) return null;
		const statut = str(fiche.d.statut);
		const sessionFiche = str(fiche.d.stripe_session);
		// Déjà traité (autre serveur, ou avant un redémarrage)
		if (sessionFiche === session.id && (statut === STATUTS.confirmee || str(fiche.d.paiement) === "Remboursé")) {
			paiementsTraites.add(session.id);
			return null;
		}
		const prestation = (await getPrestations()).find((p) => p.id === str(fiche.d.prestation));
		// En attente de paiement, ou libérée faute de paiement : on lui cherche une place.
		// Sinon (déjà confirmée par un autre paiement, annulée par l'entreprise…) : pas de place.
		const aConfirmer = statut === STATUTS.paiement || (statut === STATUTS.annulee && str(fiche.d.paiement) === "Non payé");
		const placeActuelle = Number(fiche.d.place) || 1;
		const place = !aConfirmer ? null : prestation ? await placeLibre(prestation, fiche.id, str(fiche.d.date), str(fiche.d.heure), placeActuelle, await getReglages()) : placeActuelle;

		if (place === null) {
			const remb = await stripe().refunds.create({ payment_intent: intent, metadata: { reservation: cle } }, { idempotencyKey: `remboursement-${session.id}` });
			// La fiche n'est modifiée que si ce paiement était le sien (pas une réservation confirmée par un autre paiement)
			if (aConfirmer) {
				const res = await emdashServeur(locals).handleContentUpdate("reservations", fiche.id, {
					data: { statut: STATUTS.annulee, paiement: "Remboursé", montant_paye: montant / 100, stripe_session: session.id, stripe_paiement: intent },
				});
				if (!res?.success) console.error("[reservation] remboursement automatique non noté sur la réservation :", res?.error);
			}
			paiementsTraites.add(session.id);
			return { rembourse: remb.amount, fiche, prestation, doublon: !aConfirmer };
		}

		const res = await emdashServeur(locals).handleContentUpdate("reservations", fiche.id, {
			data: {
				statut: STATUTS.confirmee,
				place,
				paiement: prestation?.paiement === "acompte" ? "Acompte payé" : "Payé",
				montant_paye: montant / 100,
				stripe_session: session.id,
				stripe_paiement: intent,
			},
		});
		if (!res?.success) throw new Error(`réservation ${cle} non confirmée : ${JSON.stringify(res?.error ?? "")}`);
		paiementsTraites.add(session.id);
		// Une autre page de paiement de la même demande est peut-être encore ouverte : fermée
		if (sessionFiche && sessionFiche !== session.id) stripe().checkout.sessions.expire(sessionFiche).catch(() => undefined);
		return { rembourse: 0, fiche, prestation, doublon: false };
	});
	if (!issue) return false as const;
	const { fiche, prestation } = issue;

	// Journal des paiements (rubrique Paiements du module paiement)
	await enregistrerPaiement(locals, {
		reference: session.id,
		type: "Réservation",
		statut: issue.rembourse ? "Remboursé" : "Payé",
		produit: `${prestation?.paiement === "acompte" ? "Acompte — " : ""}${str(fiche.d.prestation_nom)} (${str(fiche.d.date).split("-").reverse().join("/")} ${str(fiche.d.heure)})`,
		montant,
		nom: str(fiche.d.nom),
		email: str(fiche.d.email),
		telephone: str(fiche.d.telephone),
		stripe_paiement: intent,
		lien: cle,
	});

	const code = LANGUES.includes(str(fiche.d.langue)) ? str(fiche.d.langue) : LANGUE_DEFAUT;
	if (issue.rembourse) {
		await avecContexte({ langue: code, chemin: "/reservation" }, () => prevenirRemboursement(locals, { fiche: fiche.d, rembourse: issue.rembourse, doublon: issue.doublon, origine }));
		return issue.doublon ? ("confirmee" as const) : ("remboursee" as const);
	}
	if (!prestation) return "confirmee" as const;
	// E-mails dans la langue du visiteur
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
	return "confirmee" as const;
}

/** Paiement remboursé automatiquement (place reprise entre-temps, ou paiement en double) : visiteur et entreprise prévenus */
async function prevenirRemboursement(locals: { emdash?: any }, r: { fiche: Data; rembourse: number; doublon: boolean; origine: string }) {
	const infos = await getInfos();
	const reglages = await getReglages();
	const nomSite = infos.nomCommercial || new URL(r.origine).host;
	const d = r.fiche;
	const h = locale().startsWith("fr") ? str(d.heure).replace(":", "h") : str(d.heure);
	const rdv = `${str(d.prestation_nom)} — ${t("{date} à {heure}", { date: dateLongue(str(d.date)), heure: h })}`;
	const montant = euros(r.rembourse, locale());
	await envoyer(locals, {
		to: str(d.email),
		replyTo: infos.email || undefined,
		subject: r.doublon ? t("Paiement en double remboursé : {prestation}", { prestation: str(d.prestation_nom) }) : t("Créneau plus disponible : {prestation}", { prestation: str(d.prestation_nom) }),
		text: [
			t("Bonjour {nom},", { nom: str(d.nom) }),
			"",
			r.doublon
				? t("Votre réservation était déjà payée : ce deuxième paiement vous est remboursé.")
				: t("Désolés : votre paiement nous est parvenu trop tard et ce créneau a été réservé par quelqu'un d'autre entre-temps."),
			marqueEmail("reservation-annulee", langue()),
			"",
			rdv,
			"",
			t("Votre paiement de {montant} vous est remboursé : comptez quelques jours selon votre banque.", { montant }),
			...(r.doublon ? [] : ["", t("Pour choisir un autre créneau : {lien}", { lien: new URL(lien("/reservation"), r.origine).href })]),
			"",
			infos.telephone ? t("Une question ? Répondez à cet e-mail ou appelez-nous au {tel}.", { tel: infos.telephone }) : t("Une question ? Répondez simplement à cet e-mail."),
			"",
			nomSite,
		].join("\n"),
	});
	const destinataire = reglages.emailNotification || infos.email;
	if (!destinataire) return;
	await envoyer(locals, {
		to: destinataire,
		replyTo: str(d.email) || undefined,
		subject: `Paiement remboursé automatiquement : ${str(d.prestation_nom)}, ${dateLongue(str(d.date), "fr-FR")} à ${str(d.heure).replace(":", "h")}`,
		text: [
			r.doublon
				? "Ce client a payé deux fois la même réservation : le deuxième paiement lui a été remboursé automatiquement. Sa réservation reste confirmée."
				: "Ce paiement est arrivé alors que le créneau était déjà complet (place libérée après la fin de la page de paiement, puis reprise) : il a été remboursé automatiquement et le client a reçu un e-mail l'invitant à choisir un autre créneau.",
			"",
			`Montant remboursé : ${euros(r.rembourse)}`,
			"",
			str(d.nom),
			str(d.email),
			str(d.telephone),
		].join("\n"),
	});
}

/**
 * Page de paiement abandonnée ou expirée : la place est libérée (seulement si le paiement n'a pas eu lieu).
 * sessionEvenement : page de paiement dont parle la notification de Stripe ; si le visiteur en a ouvert
 * une nouvelle depuis, la notification (ancienne) est ignorée.
 */
export async function paiementAbandonne(locals: { emdash?: any }, cle: string, sessionEvenement?: string) {
	if (!UUID.test(cle)) return false;
	return enFile(async () => {
		const fiche = await ficheReservation(cle);
		if (!fiche || str(fiche.d.statut) !== STATUTS.paiement) return false;
		const sessionId = str(fiche.d.stripe_session);
		if (sessionEvenement && sessionId && sessionId !== sessionEvenement) return false;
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
	if (str(fiche.d.paiement) === "Remboursé") return "rembourse" as const;
	// Le webhook n'est peut-être pas encore arrivé : on demande à Stripe
	const id = sessionId && /^cs_[\w]+$/.test(sessionId) ? sessionId : str(fiche.d.stripe_session);
	if (!id) return "en-cours" as const;
	try {
		const session = await stripe().checkout.sessions.retrieve(id);
		if (session.metadata?.reservation !== cle) return null;
		const issue = await paiementRecu(locals, session, origine);
		if (issue === "confirmee") return "paye" as const;
		if (issue === "remboursee") return "rembourse" as const;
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
	return { slots: creneauxLibres(prestation, date, [], reglages).map(({ startTime }) => ({ startTime })) } as const;
}

/** POST du formulaire en mode Demande (même contenu que la demande envoyée au webhook dans son projet) */
export async function demander(locals: { emdash?: any }, corps: Data, origine: string): Promise<Reponse> {
	const erreur = (statut: number, message: string): Reponse => ({ statut, corps: { error: message } });
	const reglages = await getReglages();
	if (!reglages.ouvert || reglages.mode !== "demande") return erreur(503, t("Les réservations en ligne sont fermées pour le moment."));
	// Champ piège rempli (robot) : on répond comme si tout allait bien, sans rien enregistrer ni envoyer
	if (str(corps.honeypot)) return { statut: 201, corps: { ok: true, id: str(corps.requestToken), status: "pending", message: reglages.messageAttente } };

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
	if (!creneauxLibres(prestation, date, [], reglages).some((c) => c.startTime === heureChoisie))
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
				duree: prestation.duree,
				code_annulation: nouveauCode(),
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

// ── Annulation par le visiteur ───────────────────────────────────────────────

const annulationsFaites = new Set<string>();

/** Rendez-vous d'un lien d'annulation, et ce que le visiteur peut faire */
export async function rendezVousAAnnuler(code: string) {
	const reglages = await getReglages();
	const rien = { etat: "introuvable" as EtatAnnulation, fiche: null, delaiHeures: reglages.annulation.delaiHeures };
	if (!CODE_ANNULATION.test(code)) return rien;
	const { entries } = await getCollectionSysteme("reservations", { status: "published", limit: 1, where: { code_annulation: code } });
	const e = (entries as any[])[0];
	const d: Data = e?.data ?? {};
	// Vérifié aussi ici : jamais la réservation de quelqu'un d'autre si le filtre changeait
	if (!e || str(d.code_annulation) !== code) return rien;
	const etat = etatAnnulation({ statut: str(d.statut), date: str(d.date), heure: str(d.heure), paye: Number(d.montant_paye) > 0 && str(d.paiement) !== "Remboursé" }, reglages.annulation);
	return { ...rien, etat, fiche: etat === "introuvable" ? null : { id: String(d.id ?? e.id), prestation: str(d.prestation_nom), date: str(d.date), heure: str(d.heure), nom: str(d.nom), email: str(d.email), telephone: str(d.telephone) } };
}

/**
 * Annulation confirmée par le visiteur : le créneau est libéré, l'entreprise reçoit un e-mail.
 * Le visiteur reçoit le sien par le plugin (changement de statut), comme pour une annulation dans l'admin.
 */
export async function annulerParVisiteur(locals: { emdash?: any }, code: string, origine: string): Promise<EtatAnnulation> {
	return enFile(async () => {
		// Double clic : déjà fait par ce serveur (la lecture de la fiche peut dater du début de la requête)
		if (annulationsFaites.has(code)) return "annulee" as const;
		const { etat, fiche } = await rendezVousAAnnuler(code);
		if (etat !== "possible" || !fiche) return etat;
		const res = await emdashServeur(locals).handleContentUpdate("reservations", fiche.id, { data: { statut: STATUTS.annulee } });
		if (!res?.success) throw new Error(`annulation non enregistrée : ${JSON.stringify(res?.error ?? "")}`);
		annulationsFaites.add(code);
		const [infos, reglages] = await Promise.all([getInfos(), getReglages()]);
		const destinataire = reglages.emailNotification || infos.email;
		const quand = `${dateLongue(fiche.date, "fr-FR")} à ${fiche.heure.replace(":", "h")}`;
		if (destinataire)
			await envoyer(locals, {
				to: destinataire,
				replyTo: fiche.email || undefined,
				subject: `Rendez-vous annulé par le client : ${fiche.prestation}, ${quand}`,
				text: [
					"Ce rendez-vous vient d'être annulé par le client, avec le lien de son e-mail. Le créneau est de nouveau libre sur le site.",
					"",
					`${fiche.prestation} — ${quand}`,
					"",
					fiche.nom,
					fiche.email,
					fiche.telephone,
					"",
					`Gestion des réservations : ${new URL("/_emdash/admin/plugins/forge-reservation/", origine).href}`,
				].join("\n"),
			});
		return "annulee" as const;
	});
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
		duree: Number(d.duree) || prestation?.duree || 60,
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
	const code = confirmee ? str((await ficheReservation(r.cle))?.d.code_annulation) : "";
	const annulation = code ? ligneAnnulation({ code, date: r.date, heure: r.heure, paye: Boolean(r.paye), origine: r.origine, regles: r.reglages.annulation }) : "";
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
			...(annulation ? [annulation] : []),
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

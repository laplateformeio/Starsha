/**
 * Module agenda — événements saisis par le client (rubrique « Agenda » de l'admin).
 *
 *   getEvenements({ quand: "a-venir", limite: 3 })  → prochains événements, du plus proche au plus lointain
 *   getEvenements({ quand: "passes" })               → événements terminés, du plus récent au plus ancien
 *   getEvenement(slug)                                → un événement complet (page /agenda/<slug>)
 *
 * Un événement est « passé » quand sa fin (ou son début, s'il n'a pas de fin) est dépassée :
 * il disparaît tout seul de la liste « à venir », sans que le client ait à le supprimer.
 *
 * Événement récurrent (« tous les mois ») : debut / fin sont ceux de la PROCHAINE date,
 * `occurrences` contient toutes les dates et `prochaines` celles à venir (voir recurrence.ts).
 */
import type { ImageValue } from "emdash";
import { getCollectionTraduite, getEntreeTraduite } from "../../lib/contenus";
import { estDefaut, lien, locale, t } from "../../lib/langue";
import { prixNombre, prixTexte } from "../../lib/format";
import { getInfos } from "../infos/data";
import { FUSEAU, calculerOccurrences, cleDuJour, lireDatesExclues, recurrenceTexte, type Occurrence } from "./recurrence";

export { FUSEAU };
export const AGENDA_URL = "/agenda";

type Data = Record<string, any>;

export type Evenement = {
	slug: string;
	slugPage: string;
	url: string;
	titre: string;
	resume: string;
	image: ImageValue | null;
	debut: Date;
	fin: Date | null;
	journee: boolean;
	lieu: string;
	adresse: string;
	enLigne: boolean;
	/** Prix affiché, dans la langue de la page (« Gratuit », « 25 € »…), vide si aucun */
	prix: string;
	/** Prix pour Google : 0 = gratuit, null = non renseigné */
	prixNombre: number | null;
	inscription: string;
	complet: boolean;
	annule: boolean;
	passe: boolean;
	/** « Tous les mois, le 2e samedi »… ; null si l'événement ne se répète pas */
	recurrence: string | null;
	/** Toutes les dates de l'événement, et celles qui ne sont pas encore terminées */
	occurrences: Occurrence[];
	prochaines: Occurrence[];
	/** Inscription gratuite sur le site (module agenda › inscriptions) */
	inscriptionSite: boolean;
	/** Places par date (null = illimité) */
	places: number | null;
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const date = (v: unknown): Date | null => {
	if (!v) return null;
	const d = v instanceof Date ? v : new Date(String(v));
	return Number.isNaN(d.getTime()) ? null : d;
};

function versEvenement(entry: { id: string; data: Data }, maintenant = Date.now()): Evenement | null {
	const d = entry.data;
	const premier = date(d.debut);
	if (!premier) return null;
	let finPremier = date(d.fin);
	if (finPremier && finPremier < premier) finPremier = null;
	const journee = !!d.journee;
	const occurrences = calculerOccurrences({
		debut: premier,
		fin: finPremier,
		recurrence: str(d.recurrence),
		jusquau: date(d.recurrence_fin),
		exclues: lireDatesExclues(str(d.dates_exclues)),
	});
	const finDe = (o: Occurrence) => o.fin ?? (journee ? finDeJournee(o.debut) : o.debut);
	const prochaines = occurrences.filter((o) => finDe(o).getTime() >= maintenant);
	const affichee = prochaines[0] ?? occurrences[occurrences.length - 1] ?? { cle: "", debut: premier, fin: finPremier };
	const places = Number.parseInt(String(d.places ?? ""), 10);
	return {
		/** Identifiant commun à toutes les langues (slug français) : sert aux inscriptions */
		slug: String((entry as any).slugDefaut ?? entry.id),
		/** Slug de la fiche dans la langue de la page (adresse) */
		slugPage: entry.id,
		url: lien(`${AGENDA_URL}/${entry.id}`),
		titre: d.title,
		resume: str(d.resume),
		image: d.image ?? null,
		debut: affichee.debut,
		fin: affichee.fin,
		journee,
		lieu: str(d.lieu),
		adresse: str(d.adresse),
		enLigne: !!d.en_ligne,
		prix: prixTexte(d.prix_type, d.prix_montant),
		prixNombre: prixNombre(d.prix_type, d.prix_montant),
		inscription: str(d.lien_inscription),
		complet: !!d.complet,
		annule: !!d.annule,
		passe: prochaines.length === 0,
		recurrence: occurrences.length > 1 ? recurrenceTexte(str(d.recurrence), premier) : null,
		occurrences,
		prochaines,
		inscriptionSite: !!d.inscription_site,
		places: Number.isFinite(places) && places > 0 ? places : null,
	};
}

function finDeJournee(d: Date) {
	// 23:59 heure de Paris, approximée à +1 jour : suffisant pour savoir si l'événement est passé
	return new Date(d.getTime() + 24 * 3600 * 1000);
}

export async function getEvenements(opts: { quand?: "a-venir" | "passes" | "tous"; limite?: number } = {}) {
	const quand = opts.quand ?? "a-venir";
	const { entries, cacheHint } = await getCollectionTraduite("evenements", { status: "published", limit: 500 });
	let liste = (entries as any[]).map((e) => versEvenement(e)).filter((e): e is Evenement => !!e);
	if (quand === "a-venir") liste = liste.filter((e) => !e.passe).sort((a, b) => +a.debut - +b.debut);
	else if (quand === "passes") liste = liste.filter((e) => e.passe).sort((a, b) => +b.debut - +a.debut);
	else liste.sort((a, b) => +a.debut - +b.debut);
	return { evenements: opts.limite ? liste.slice(0, opts.limite) : liste, cacheHint };
}

export async function getEvenement(slug: string) {
	const { entry, error, cacheHint } = await getEntreeTraduite("evenements", slug);
	if (error) throw error;
	const e = entry ? versEvenement(entry as any) : null;
	if (!entry || !e) return { evenement: null, entry: null, cacheHint };
	return { evenement: { ...e, description: (entry.data as Data).description ?? [] }, entry, cacheHint };
}

/** Lieu et adresse à afficher : ceux de l'événement, sinon ceux de l'entreprise */
export async function lieuComplet(e: Evenement) {
	if (e.enLigne) return { lieu: e.lieu || t("En ligne"), adresse: "", itineraire: "" };
	const infos = await getInfos();
	const adresse = e.adresse || (e.lieu ? "" : infos.adresseComplete);
	const lieu = e.lieu || infos.nomCommercial || "";
	return {
		lieu,
		adresse,
		itineraire: adresse ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(adresse)}` : "",
	};
}

// ── Affichage des dates en français, à l'heure de Paris ──────────────────────────
/** Dates dans la langue de la page */
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale(), { timeZone: FUSEAU, ...o });
/** Format fixe (comparaisons, fichiers .ics) : ne dépend pas de la langue */
const fmtFixe = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { timeZone: FUSEAU, ...o });
const jourCle = (d: Date) => fmtFixe({ year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const heure = (d: Date) => {
	const h = fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
	return estDefaut() ? h.replace(":", "h").replace(/h00$/, "h") : h;
};

/** Morceaux de date pour une vignette : { jour: "13", mois: "mars", annee: "2027" } */
export function vignette(d: Date) {
	return {
		jour: fmt({ day: "numeric" }).format(d),
		mois: fmt({ month: "short" }).format(d).replace(".", ""),
		annee: fmt({ year: "numeric" }).format(d),
	};
}

/** « Samedi 13 mars 2027, 10h – 17h », « Du 13 au 14 mars 2027 », « Samedi 13 mars 2027 »… */
export function quandTexte(e: Pick<Evenement, "debut" | "fin" | "journee">) {
	const long = fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
	const premiereMaj = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
	const { debut, fin, journee } = e;
	if (fin && jourCle(fin) !== jourCle(debut)) {
		const memeMois = fmtFixe({ month: "numeric", year: "numeric" }).format(debut) === fmtFixe({ month: "numeric", year: "numeric" }).format(fin);
		const memeAnnee = fmtFixe({ year: "numeric" }).format(debut) === fmtFixe({ year: "numeric" }).format(fin);
		const d1 = memeMois
			? fmt({ day: "numeric" }).format(debut)
			: fmt(memeAnnee ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" }).format(debut);
		const texte = t("Du {debut} au {fin}", { debut: d1, fin: fmt({ day: "numeric", month: "long", year: "numeric" }).format(fin) });
		return journee ? texte : `${texte}, ${heure(debut)} – ${heure(fin)}`;
	}
	const jour = premiereMaj(long.format(debut));
	if (journee) return jour;
	return fin ? `${jour}, ${heure(debut)} – ${heure(fin)}` : `${jour}, ${heure(debut)}`;
}

// ── Fichier .ics (ajout au calendrier) ───────────────────────────────────────────
const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsJour = (d: Date) => jourCle(d).split("/").reverse().join("");
const icsTexte = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

export function ics(e: Evenement, opts: { url: string; lieu: string; organisateur: string }) {
	const lignes = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		`PRODID:-//${icsTexte(opts.organisateur)}//Agenda//FR`,
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		`UID:${e.slug}-${cleDuJour(e.debut)}@${new URL(opts.url).host}`,
		`DTSTAMP:${icsDate(new Date())}`,
	];
	if (e.journee) {
		const fin = new Date((e.fin ?? e.debut).getTime() + 24 * 3600 * 1000);
		lignes.push(`DTSTART;VALUE=DATE:${icsJour(e.debut)}`, `DTEND;VALUE=DATE:${icsJour(fin)}`);
	} else {
		lignes.push(`DTSTART:${icsDate(e.debut)}`, `DTEND:${icsDate(e.fin ?? new Date(e.debut.getTime() + 3600 * 1000))}`);
	}
	lignes.push(`SUMMARY:${icsTexte(e.titre)}`);
	if (e.resume) lignes.push(`DESCRIPTION:${icsTexte(`${e.resume}\n\n${opts.url}`)}`);
	if (opts.lieu) lignes.push(`LOCATION:${icsTexte(opts.lieu)}`);
	lignes.push(`URL:${opts.url}`);
	if (e.annule) lignes.push("STATUS:CANCELLED");
	lignes.push("END:VEVENT", "END:VCALENDAR");
	return lignes.map(replier).join("\r\n") + "\r\n";
}

const encodeur = new TextEncoder();
const octets = (s: string) => encodeur.encode(s).length;

/** Les lignes d'un .ics ne doivent pas dépasser 75 octets : on les replie (sans couper un caractère accentué) */
function replier(ligne: string) {
	const morceaux: string[] = [];
	let courant = "";
	for (const c of ligne) {
		if (octets(courant + c) > (morceaux.length ? 74 : 75)) {
			morceaux.push(courant);
			courant = "";
		}
		courant += c;
	}
	morceaux.push(courant);
	return morceaux.join("\r\n ");
}

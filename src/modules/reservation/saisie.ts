/**
 * Module réservation — lecture des saisies de l'admin (sans dépendance à EmDash : testé dans tests/).
 * Horaires et dates sont tapés à la main par le client : on accepte « 9h », « 9h30 », « 09:30 »,
 * « 24/12/2026 », « 2026-12-24 »… Une ligne illisible est ignorée.
 */
import { isValidISODate } from "./logique/slot-utils";
import type { PayloadBookingAvailability, PayloadBookingException } from "./logique/types";

type Data = Record<string, any>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const JOURS: Record<string, string> = { Dimanche: "0", Lundi: "1", Mardi: "2", Mercredi: "3", Jeudi: "4", Vendredi: "5", Samedi: "6" };

/** « 9h », « 9h30 », « 09:30 », « 9 » → « 09:30 » ; null si illisible */
export function heure(texte: unknown): string | null {
	const m = str(texte).toLowerCase().replace(/\s/g, "").match(/^(\d{1,2})(?:[h:](\d{2})?)?$/);
	if (!m) return null;
	const h = Number(m[1]);
	const min = Number(m[2] ?? 0);
	if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
	return `${String(h === 24 ? 23 : h).padStart(2, "0")}:${String(h === 24 ? 59 : min).padStart(2, "0")}`;
}

/** « 24/12/2026 », « 24/12/26 » ou « 2026-12-24 » → « 2026-12-24 » ; null si illisible */
export function dateIso(texte: unknown): string | null {
	const s = str(texte);
	if (isValidISODate(s)) return s;
	const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
	if (!m) return null;
	const iso = `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
	return isValidISODate(iso) ? iso : null;
}

/** Lignes « Horaires » (jour, de, à) → plages au format du calcul des créneaux */
export function versDisponibilites(prestation: string, lignes: unknown): PayloadBookingAvailability[] {
	if (!Array.isArray(lignes)) return [];
	return lignes.flatMap((l: Data, i) => {
		const weekday = JOURS[str(l?.jour)];
		const startTime = heure(l?.debut);
		const endTime = heure(l?.fin);
		return weekday && startTime && endTime && startTime < endTime ? [{ id: String(i), service: prestation, weekday, startTime, endTime }] : [];
	});
}

/** Lignes « Jours particuliers » (date, fermé / ouvert, de, à) → exceptions */
export function versExceptions(lignes: unknown): PayloadBookingException[] {
	if (!Array.isArray(lignes)) return [];
	return lignes.flatMap((l: Data): PayloadBookingException[] => {
		const date = dateIso(l?.date);
		if (!date) return [];
		if (str(l?.type).startsWith("Fermé")) return [{ date, type: "closed" }];
		const startTime = heure(l?.debut);
		const endTime = heure(l?.fin);
		return startTime && endTime && startTime < endTime ? [{ date, type: "open", startTime, endTime }] : [];
	});
}

/** Jours particuliers d'une prestation + ceux de tout le site (ceux de la prestation l'emportent à la même date) */
export function fusionnerExceptions(propres: PayloadBookingException[], generales: PayloadBookingException[]) {
	const dates = new Set(propres.map((e) => e.date));
	return [...propres, ...generales.filter((e) => !dates.has(e.date))];
}

/**
 * Lien Cal.com saisi par le client → lien et adresse attendus par le calendrier Cal.com.
 *   « https://cal.com/atelier/30min » → { calLink: "atelier/30min", origin: "https://app.cal.com" }
 *   « atelier/30min »                 → idem
 *   « https://rdv.monsite.fr/atelier/30min » (Cal.com installé ailleurs) → origin « https://rdv.monsite.fr »
 */
export function lienCalcom(saisie: unknown): { calLink: string; origin: string } | null {
	let texte = str(saisie);
	if (!texte) return null;
	if (!/^https?:\/\//i.test(texte)) texte = `https://cal.com/${texte.replace(/^\/+/, "")}`;
	let url: URL;
	try {
		url = new URL(texte);
	} catch {
		return null;
	}
	const calLink = url.pathname.replace(/^\/+|\/+$/g, "");
	if (url.protocol !== "https:" || !/^[\w.-]+(\/[\w.-]+)*$/.test(calLink)) return null;
	const hote = url.hostname.replace(/^www\./, "");
	const origin = hote === "cal.com" || hote === "app.cal.com" ? "https://app.cal.com" : hote === "cal.eu" || hote === "app.cal.eu" ? "https://app.cal.eu" : url.origin;
	return { calLink, origin };
}

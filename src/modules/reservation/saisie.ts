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

// ── Page « Gestion des réservations » : horaires et fermetures en texte ─────

export const JOURS_SEMAINE = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"] as const;

type LigneHoraire = { jour: string; debut: string; fin: string };
type LigneException = { date: string; type: string; debut?: string; fin?: string };

/** « 09:00 » → « 9h », « 09:30 » → « 9h30 » */
export function heureCourte(h: string) {
	const [hh, mm] = h.split(":");
	return `${Number(hh)}h${mm && mm !== "00" ? mm : ""}`;
}

/** « 9h-12h, 14h-18h » → [["09:00","12:00"],["14:00","18:00"]] ; null si une plage est illisible */
export function lirePlages(texte: unknown): [string, string][] | null {
	const s = str(texte);
	if (!s || /^ferm/i.test(s)) return [];
	const plages: [string, string][] = [];
	for (const morceau of s.split(/[,;]|\bet\b/)) {
		if (!morceau.trim()) continue;
		const m = morceau.split(/\s*(?:-|–|à|a)\s*/).filter(Boolean);
		const debut = heure(m[0]);
		const fin = heure(m[1]);
		if (m.length !== 2 || !debut || !fin || debut >= fin) return null;
		plages.push([debut, fin]);
	}
	return plages;
}

/** Texte par jour (« Lundi » → « 9h-12h, 14h-18h ») → lignes « Horaires » ; erreurs lisibles */
export function lireHoraires(parJour: Record<string, unknown>) {
	const lignes: LigneHoraire[] = [];
	const erreurs: string[] = [];
	for (const jour of JOURS_SEMAINE) {
		const plages = lirePlages(parJour[jour]);
		if (plages === null) erreurs.push(`${jour} : « ${str(parJour[jour])} » (écrire par exemple 9h-12h, 14h-18h)`);
		else for (const [debut, fin] of plages) lignes.push({ jour, debut, fin });
	}
	return { lignes, erreurs };
}

/** Lignes « Horaires » → texte par jour */
export function ecrireHoraires(lignes: unknown): Record<string, string> {
	const parJour: Record<string, string[]> = {};
	for (const l of Array.isArray(lignes) ? (lignes as Data[]) : []) {
		const debut = heure(l?.debut);
		const fin = heure(l?.fin);
		if (!debut || !fin) continue;
		(parJour[str(l?.jour)] ??= []).push(`${heureCourte(debut)}-${heureCourte(fin)}`);
	}
	return Object.fromEntries(JOURS_SEMAINE.map((j) => [j, (parJour[j] ?? []).join(", ")]));
}

const jourSuivant = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const dateFr = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Fermetures et ouvertures exceptionnelles, une par ligne :
 *   « 25/12/2026 »                      fermé ce jour-là
 *   « du 01/08/2027 au 15/08/2027 »     fermé du … au … (inclus, 366 jours au plus)
 *   « 27/12/2026 : 10h-16h »            ouvert ce jour-là, de 10h à 16h
 */
export function lireFermetures(texte: unknown) {
	const lignes: LigneException[] = [];
	const erreurs: string[] = [];
	for (const brut of str(texte).split(/\r?\n/)) {
		const ligne = brut.trim();
		if (!ligne) continue;
		const plage = ligne.match(/^du\s+(\S+)\s+au\s+(\S+)/i);
		if (plage) {
			const debut = dateIso(plage[1]);
			const fin = dateIso(plage[2]);
			if (!debut || !fin || fin < debut || (Date.parse(fin) - Date.parse(debut)) / 86_400_000 > 366) {
				erreurs.push(`« ${ligne} » (écrire par exemple du 01/08/2027 au 15/08/2027)`);
				continue;
			}
			for (let d = debut; d <= fin; d = jourSuivant(d)) lignes.push({ date: d, type: "Fermé" });
			continue;
		}
		const m = ligne.match(/^(\S+?)\s*(?::|\s)\s*(.*)$/) ?? [ligne, ligne, ""];
		const date = dateIso(m[1]);
		const reste = (m[2] ?? "").trim();
		if (!date) {
			erreurs.push(`« ${ligne} » (date illisible)`);
			continue;
		}
		if (!reste || /^ferm/i.test(reste)) {
			lignes.push({ date, type: "Fermé" });
			continue;
		}
		const plages = lirePlages(reste.replace(/^ouvert\s*/i, ""));
		if (!plages?.length) {
			erreurs.push(`« ${ligne} » (écrire par exemple 27/12/2026 : 10h-16h)`);
			continue;
		}
		for (const [debut, fin] of plages) lignes.push({ date, type: "Ouvert (horaires ci-dessous)", debut, fin });
	}
	return { lignes, erreurs };
}

/** Lignes « Jours particuliers » → texte (jours fermés qui se suivent regroupés en « du … au … ») */
export function ecrireFermetures(lignes: unknown): string {
	const exceptions = versExceptions(lignes).sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
	const sortie: string[] = [];
	let i = 0;
	while (i < exceptions.length) {
		const e = exceptions[i];
		if (e.type === "closed") {
			let fin = e.date;
			while (exceptions[i + 1]?.type === "closed" && exceptions[i + 1].date === jourSuivant(fin)) fin = exceptions[++i].date;
			sortie.push(fin === e.date ? dateFr(e.date) : `du ${dateFr(e.date)} au ${dateFr(fin)}`);
		} else {
			const plages = [`${heureCourte(e.startTime!)}-${heureCourte(e.endTime!)}`];
			while (exceptions[i + 1]?.type === "open" && exceptions[i + 1].date === e.date) {
				const s = exceptions[++i];
				plages.push(`${heureCourte(s.startTime!)}-${heureCourte(s.endTime!)}`);
			}
			sortie.push(`${dateFr(e.date)} : ${plages.join(", ")}`);
		}
		i++;
	}
	return sortie.join("\n");
}

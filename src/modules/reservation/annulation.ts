/**
 * Module réservation — annulation par le visiteur (lien dans l'e-mail de confirmation).
 * Règles et ligne de l'e-mail (testées) ; la recherche et l'enregistrement sont dans data.ts.
 */
import { langue, lien, t } from "../../lib/langue";
import { versUtc } from "./ics";

const HEURE = 3_600_000;

export type EtatAnnulation =
	| "possible"
	/** déjà annulée */
	| "annulee"
	/** rendez-vous passé ou commencé */
	| "passee"
	/** moins de X heures avant : contacter l'entreprise */
	| "tard"
	/** payée en ligne : le remboursement se décide avec l'entreprise */
	| "payee"
	/** lien faux, ou annulation en ligne éteinte */
	| "introuvable";

export type ReglesAnnulation = { active: boolean; delaiHeures: number };

/**
 * Règles lues dans « Réglages des réservations » (site et plugin : même lecture).
 * Réglage jamais enregistré (vide dans la base) : allumé, 24 h. L'API des plugins renvoie 1 / 0 pour une case.
 */
export function reglesAnnulation(d: Record<string, unknown>): ReglesAnnulation {
	const v = d.annulation_delai;
	const heures = v === null || v === undefined || v === "" ? 24 : Math.round(Number(v));
	return {
		active: !(d.annulation_en_ligne === false || d.annulation_en_ligne === 0 || d.annulation_en_ligne === "0"),
		delaiHeures: Number.isFinite(heures) ? Math.min(720, Math.max(0, heures)) : 24,
	};
}

/** Le visiteur peut-il encore annuler ce rendez-vous lui-même ? */
export function etatAnnulation(r: { statut: string; date: string; heure: string; paye: boolean }, regles: ReglesAnnulation, maintenant = Date.now()): EtatAnnulation {
	if (r.statut === "Annulée") return "annulee";
	if (!regles.active || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !/^\d{2}:\d{2}$/.test(r.heure)) return "introuvable";
	const reste = versUtc(r.date, r.heure).getTime() - maintenant;
	if (reste <= 0) return "passee";
	if (r.paye) return "payee";
	return reste < regles.delaiHeures * HEURE ? "tard" : "possible";
}

/** Code secret du lien (différent de la clé du fichier agenda, qu'on peut partager avec d'autres) */
export const CODE_ANNULATION = /^[\w-]{20,64}$/;

/** « Annuler mon rendez-vous (jusqu'à 24 h avant) : https://… » ; vide si ce n'est pas (ou plus) possible */
export function ligneAnnulation(r: { code: string; date: string; heure: string; paye: boolean; origine: string; regles: ReglesAnnulation }, langueClient = langue()) {
	if (!CODE_ANNULATION.test(r.code) || etatAnnulation({ statut: "Confirmée", date: r.date, heure: r.heure, paye: r.paye }, r.regles) !== "possible") return "";
	const url = new URL(`${lien("/reservation/annulation", langueClient)}?code=${encodeURIComponent(r.code)}`, r.origine).href;
	return r.regles.delaiHeures > 0
		? t("Annuler mon rendez-vous (jusqu'à {n} h avant) : {lien}", { n: r.regles.delaiHeures, lien: url }, langueClient)
		: t("Annuler mon rendez-vous : {lien}", { lien: url }, langueClient);
}

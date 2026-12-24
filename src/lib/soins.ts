/** Soins rangés par onglet « Pour elle / Pour lui » (page des massages). Contenu : admin › Prestations réservables. */
import { getPrestations, type Prestation, type Public } from "../modules/reservation/data";
import { moduleActif } from "./modules";
import { t } from "./langue";
import { titreRiche } from "./titre";

export type Onglet = { code: Public; nom: string; soins: Prestation[] };

/** Un onglet par public ; un seul (sans barre d'onglets) si les soins sont les mêmes pour tout le monde */
export async function getSoinsParPublic(): Promise<Onglet[]> {
	if (!moduleActif("reservation")) return [];
	const soins = await getPrestations();
	if (!soins.length) return [];
	const onglets: Omit<Onglet, "soins">[] = [
		{ code: "elle", nom: t("Pour elle") },
		{ code: "lui", nom: t("Pour lui") },
	];
	if (!onglets.every(({ code }) => soins.some((s) => s.public === code))) return [{ ...onglets[0], soins }];
	return onglets.map((o) => ({ ...o, soins: soins.filter((s) => !s.public || s.public === o.code) }));
}

/** Ancre d'un soin dans la page des massages (un soin « Tout le monde » est présent dans les deux onglets) */
export const ancreSoin = (code: Public, soin: Prestation) => `${code}-${soin.slug}`;

/** Nom d'un soin avec sa fin en italique : « Massage du *visage* », « *Madérothérapie* » */
export function titreSoin(nom: string) {
	const m = nom.match(/^(Massage(?: (?:aux|au|à la|à l['’]|du|de la|de l['’]|des))?) ?(.+)$/i);
	if (m) return titreRiche(`${m[1]} *${m[2]}*`);
	return titreRiche(/^\p{L}+$/u.test(nom) ? `*${nom}*` : nom);
}

/** Nom court pour les raccourcis du haut de page : « Pierres chaudes », « Relaxant aux huiles » */
export function nomCourt(nom: string) {
	const court = nom.replace(/^Massage (?:(?:aux|au|à la|à l['’]|du|de la|de l['’]|des) ?)?/i, "");
	return court.charAt(0).toUpperCase() + court.slice(1);
}

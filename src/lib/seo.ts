/**
 * Référencement : textes tirés du contenu saisi par le client, dans la langue de la page.
 *  - descriptionHero("services") : sous-titre de l'en-tête de page, utilisé comme description Google ;
 *  - imageParDefaut() : image de partage (Facebook, LinkedIn…) quand la page n'en a pas : photo de l'en-tête
 *    de l'accueil, sinon le logo.
 * Sans le module sections, ces fonctions renvoient null.
 */
import { mediaUrl } from "./media";

const sections = import.meta.glob<{ getHero: (page: string) => Promise<Record<string, any> | null> }>("../modules/sections/data.ts");
const heros = async (page: string) => {
	const charger = Object.values(sections)[0];
	return charger ? (await charger()).getHero(page) : null;
};

/** Texte ramené à une longueur adaptée à Google (155 caractères au plus, coupé sur un mot) */
export function resume(texte: unknown, max = 155): string | null {
	const t = String(texte ?? "").replace(/\s+/g, " ").trim();
	if (!t) return null;
	return t.length <= max ? t : `${t.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
}

export async function descriptionHero(page: string): Promise<string | null> {
	return resume((await heros(page))?.sous_titre);
}

export async function imageParDefaut(): Promise<string | null> {
	return mediaUrl((await heros("accueil"))?.image);
}

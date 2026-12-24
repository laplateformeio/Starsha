/** Icônes et noms de compte des réseaux sociaux (pied de page, haut de l'accueil, page Contact). */
const fichiers = import.meta.glob<string>("../assets/reseaux/*.svg", { query: "?raw", import: "default", eager: true });

/** Dessin seul (icônes simple-icons), à la couleur du texte ; undefined si le réseau n'a pas d'icône */
export const iconeReseau = (nom: string, taille = 18) =>
	fichiers[`../assets/reseaux/${nom}.svg`]?.replace(/<title>.*?<\/title>/, "").replace('<svg role="img"', `<svg aria-hidden="true" fill="currentColor" width="${taille}" height="${taille}"`);

/** « https://www.tiktok.com/@starsha?lang=fr » → « @starsha » ; vide si l'adresse ne mène pas à un compte */
export function nomDuCompte(url: string): string {
	try {
		const dernier = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
		const nom = decodeURIComponent(dernier).replace(/^@/, "");
		return /^[\w.-]{2,}$/.test(nom) && !/\.(php|html?)$/.test(nom) ? `@${nom}` : "";
	} catch {
		return "";
	}
}

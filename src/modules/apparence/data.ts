/**
 * Module apparence — couleurs choisies par le client dans l'admin (rubrique « Apparence du site »).
 *
 * Le client choisit 7 couleurs (principale, secondaire, foncée, fond, rose, petits titres, cartes). Tout le reste est
 * calculé pour que le site reste lisible quoi qu'il choisisse :
 *  - la couleur du texte (foncée ou claire) selon le fond, et selon la couleur des cartes ;
 *  - les nuances (surface alternée, bordures, texte atténué) à partir du fond ;
 *  - la couleur du texte sur les boutons et sur la couleur foncée ;
 *  - la couleur principale est ajustée si elle est trop peu contrastée avec le fond
 *    pour des liens lisibles (contraste minimum 3:1).
 *
 * Résultat : des variables CSS (--color-…) appliquées sur <html>, qui remplacent celles
 * de src/styles/global.css. Les composants n'ont rien à changer, tant qu'ils utilisent
 * les couleurs du thème (bg-primaire, text-accent, classe « carte »…) et pas des couleurs fixes.
 */
import { moduleActif } from "../../lib/modules";
import { getEntreeSysteme } from "../../lib/contenus";
import { CLAIR, SOMBRE, assurerContraste, isHex, mix, texteSur, variablesPourCarte, variablesPourFond } from "../../lib/couleurs";

/** Variables CSS calculées à partir des choix du client, ou null (design d'origine) */
export async function getThemeVariables(): Promise<Record<string, string> | null> {
	// Module éteint : couleurs d'origine du design
	if (!moduleActif("apparence")) return null;
	const { entry } = await getEntreeSysteme("apparence", "couleurs");
	const d = (entry?.data ?? {}) as Record<string, unknown>;
	if (!d.personnaliser) return null;
	if (![d.couleur_principale, d.couleur_accent, d.couleur_fond].every(isHex)) return null;

	const fond = d.couleur_fond as string;
	const { "--color-texte": texte } = variablesPourFond(fond);
	const principale = assurerContraste(d.couleur_principale as string, fond, texte, 3);
	const accent = d.couleur_accent as string;
	const secondaire = isHex(d.couleur_secondaire) ? (d.couleur_secondaire as string) : mix(principale, fond, 0.6);
	const carte = isHex(d.couleur_carte) ? (d.couleur_carte as string) : mix(fond, CLAIR, 0.6);
	// Propres à Starsha : rose du haut des pages et petits titres (lisibles sur le fond ET sur le rose)
	const rose = isHex(d.couleur_rose) ? (d.couleur_rose as string) : mix(principale, fond, 0.85);
	const petitsTitres = isHex(d.couleur_petits_titres) ? (d.couleur_petits_titres as string) : principale;

	return {
		"--color-rose": rose,
		"--color-rose-texte": texteSur(rose) === CLAIR ? CLAIR : texteSur(fond) === SOMBRE ? texte : SOMBRE,
		"--color-bordeaux": assurerContraste(assurerContraste(petitsTitres, fond, texte, 4.5), rose, texteSur(rose), 4.5),
		"--color-sauge-claire": assurerContraste(secondaire, accent, texteSur(accent), 3.2),
		"--color-fond": fond,
		...variablesPourFond(fond),
		"--color-surface": mix(rose, fond, 0.5),
		"--color-primaire": principale,
		"--color-primaire-fonce": mix(principale, texteSur(principale) === CLAIR ? "#000000" : "#ffffff", 0.18),
		"--color-primaire-texte": texteSur(principale),
		"--color-secondaire": secondaire,
		"--color-secondaire-texte": texteSur(secondaire),
		"--color-accent": accent,
		"--color-accent-texte": texteSur(accent) === CLAIR ? mix(CLAIR, fond, 0.15) : SOMBRE,
		...variablesPourCarte(carte),
	};
}

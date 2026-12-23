/**
 * Template La Forge — textes du formulaire de réservation dans la langue de la page.
 *
 * Les phrases sont écrites en français dans les composants : tr("Continuer") ;
 * la page passe le dictionnaire de sa langue (src/modules/multilingue/textes/<code>.ts)
 * dans config.textes, et la locale des dates dans config.locale (« en-GB »…).
 * Une phrase absente du dictionnaire reste en français, comme t() côté serveur.
 */
import { createContext, useContext, type ReactNode } from "react";

export type Traducteur = ((phrase: string, valeurs?: Record<string, string | number>) => string) & { locale: string };

function creer(dictionnaire: Record<string, string> = {}, locale = "fr-FR"): Traducteur {
	const tr = ((phrase: string, valeurs?: Record<string, string | number>) => {
		const texte = dictionnaire[phrase] ?? phrase;
		return valeurs ? texte.replace(/\{(\w+)\}/g, (m, k) => (k in valeurs ? String(valeurs[k]) : m)) : texte;
	}) as Traducteur;
	tr.locale = locale;
	return tr;
}

const Contexte = createContext<Traducteur>(creer());

export function Textes({ dictionnaire, locale, children }: { dictionnaire?: Record<string, string>; locale?: string; children: ReactNode }) {
	return <Contexte.Provider value={creer(dictionnaire, locale)}>{children}</Contexte.Provider>;
}

/** Dans un composant : const tr = useTr(); tr("Continuer") ; tr.locale pour les dates */
export const useTr = () => useContext(Contexte);

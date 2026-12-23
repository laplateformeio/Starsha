/**
 * Langue courante du site, textes traduits et adresses dans chaque langue.
 *
 * Sans le module multilingue : tout est en français, rien ne change.
 * Avec le module (src/modules/multilingue/langues.json) :
 *   /services        → français (langue par défaut, sans préfixe)
 *   /en/services     → anglais ; /en/about → la page « a-propos » en anglais
 * Le middleware (src/middleware.ts) détecte la langue dans l'adresse et la range ici
 * pour toute la durée de la requête.
 *
 *   t("Voir tout l'agenda")              → « See the full calendar » en anglais
 *   t("Plus que {n} places", { n: 3 })   → avec une valeur
 *   lien("/agenda")                      → « /en/events » en anglais
 *   langue(), locale()                   → « en », « en-GB » (pour les dates)
 *
 * Les textes : la clé est la phrase en français ; les traductions sont dans
 * src/modules/multilingue/textes/<code>.ts. Une phrase non traduite reste en français.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { moduleActif } from "./modules";

type InfoLangue = { nom: string; court: string; intl: string };
type Config = { ordre: string[]; langues: Record<string, InfoLangue>; adresses: Record<string, Record<string, string>> };

const fichiers = import.meta.glob<{ default: Config }>("../modules/multilingue/langues.json", { eager: true });
const CONFIG: Config = Object.values(fichiers)[0]?.default ?? {
	ordre: ["fr"],
	langues: { fr: { nom: "Français", court: "FR", intl: "fr-FR" } },
	adresses: {},
};

export const LANGUE_DEFAUT = CONFIG.ordre[0] ?? "fr";
// Module multilingue éteint (MODULE_MULTILINGUE=false) : site dans la langue principale seulement
export const LANGUES = moduleActif("multilingue") ? CONFIG.ordre : [LANGUE_DEFAUT];
export const MULTILINGUE = LANGUES.length > 1;
export const infoLangue = (code: string): InfoLangue => CONFIG.langues[code] ?? { nom: code, court: code.toUpperCase(), intl: code };

const dictionnaires = Object.fromEntries(
	Object.entries(import.meta.glob<{ default: Record<string, string> }>("../modules/multilingue/textes/*.ts", { eager: true })).map(([chemin, m]) => [
		chemin.match(/([\w-]+)\.ts$/)![1],
		m.default,
	]),
);

// ── Langue de la requête en cours ─────────────────────────────────────────────
export type Contexte = {
	langue: string;
	/** Adresse demandée par le visiteur (ex. /en/about) */
	chemin: string;
	/** Même page dans chaque langue, quand une page la connaît (ex. un article traduit) */
	alternatives?: Record<string, string>;
};
const stockage = new AsyncLocalStorage<Contexte>();
export const avecContexte = <T>(ctx: Contexte, fn: () => T) => stockage.run(ctx, fn);
export const contexte = (): Contexte | undefined => stockage.getStore();
export const langue = () => contexte()?.langue ?? LANGUE_DEFAUT;
export const locale = (code = langue()) => infoLangue(code).intl;
export const estDefaut = (code = langue()) => code === LANGUE_DEFAUT;

/** Texte traduit (la clé est la phrase en français) */
/** Dictionnaire d'une langue (pour un composant côté navigateur, ex. formulaire de réservation) ; vide en langue par défaut */
export const dictionnaire = (code = langue()): Record<string, string> => (code === LANGUE_DEFAUT ? {} : (dictionnaires[code] ?? {}));

export function t(phrase: string, valeurs?: Record<string, string | number>, code = langue()): string {
	const texte = (code === LANGUE_DEFAUT ? undefined : dictionnaires[code]?.[phrase]) ?? phrase;
	return valeurs ? texte.replace(/\{(\w+)\}/g, (m, k) => (k in valeurs ? String(valeurs[k]) : m)) : texte;
}

// ── Adresses ───────────────────────────────────────────────────────────────────
const correspondances = (code: string) =>
	Object.entries(CONFIG.adresses[code] ?? {}).sort((a, b) => b[0].length - a[0].length);

/** Adresse française → adresse dans la langue demandée (« /agenda/x » → « /en/events/x ») */
export function lien(cheminFr: string, code = langue()): string {
	if (!cheminFr.startsWith("/") || cheminFr.startsWith("//") || cheminFr.startsWith("/_")) return cheminFr;
	if (code === LANGUE_DEFAUT || !LANGUES.includes(code)) return cheminFr;
	// Déjà une adresse dans une langue (ex. un lien saisi « /en/about ») : on n'y touche pas
	if (analyser(cheminFr.split(/[?#]/)[0])) return cheminFr;
	const [chemin, suite = ""] = cheminFr.split(/(?=[?#])/);
	let traduit = chemin.replace(/^\/+/, "");
	for (const [fr, autre] of correspondances(code)) {
		if (traduit === fr || traduit.startsWith(`${fr}/`)) {
			traduit = autre + traduit.slice(fr.length);
			break;
		}
	}
	return `/${code}${traduit ? `/${traduit}` : ""}${suite}`;
}

/** Adresse demandée → { langue, adresse française } ; null si l'adresse n'est pas préfixée par une langue */
export function analyser(chemin: string): { langue: string; cheminFr: string } | null {
	const m = chemin.match(/^\/([a-z]{2}(?:-[a-z0-9]+)?)(\/.*)?$/i);
	if (!m || !MULTILINGUE) return null;
	const code = m[1].toLowerCase();
	if (code === LANGUE_DEFAUT || !LANGUES.includes(code)) return null;
	let reste = (m[2] ?? "/").replace(/^\/+/, "");
	for (const [fr, autre] of correspondances(code)) {
		if (reste === autre || reste.startsWith(`${autre}/`)) {
			reste = fr + reste.slice(autre.length);
			break;
		}
	}
	return { langue: code, cheminFr: `/${reste}` };
}

/** Adresse française de la page courante, quelle que soit la langue */
export const cheminFrCourant = () => {
	const c = contexte();
	return c ? (analyser(c.chemin)?.cheminFr ?? c.chemin) : "/";
};

/** Même page dans toutes les langues (sélecteur de langue, balises hreflang) */
export function alternatives(): Record<string, string> {
	const c = contexte();
	const fr = cheminFrCourant();
	return Object.fromEntries(LANGUES.map((code) => [code, c?.alternatives?.[code] ?? lien(fr, code)]));
}

/** Une page qui connaît ses traductions (article, événement…) le signale ici */
export function definirAlternatives(adresses: Record<string, string>) {
	const c = contexte();
	if (c) c.alternatives = { ...c.alternatives, ...adresses };
}

/** Formulaire (plugin Forms) dans la langue de la page : « contact » → « contact-en » s'il existe une version anglaise */
export function formulaireLangue(slug: string, code = langue()): string {
	return code === LANGUE_DEFAUT ? slug : `${slug}-${code}`;
}

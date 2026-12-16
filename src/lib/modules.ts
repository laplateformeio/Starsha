/**
 * Interrupteurs des modules : allumer ou éteindre un module sans supprimer de fichier.
 *
 * Réglage, par ordre de priorité :
 *  1. le .env du site : MODULE_BLOG=false (MODULE_ + identifiant du module en majuscules) ;
 *  2. forge.config.json › "actifs" : { "blog": false } (enregistré dans Git avec le site du client) ;
 *  3. sinon : allumé.
 * Les modules obligatoires (core, infos, maintenance) sont toujours allumés.
 *
 * Un module éteint : ses pages donnent une 404 (middleware), ses composants n'affichent rien,
 * ses liens disparaissent du menu et des boutons, il sort du plan du site, ses rubriques sont
 * masquées dans l'admin (synchroniserAdmin). Ses données restent : le rallumer fait tout revenir.
 * Un changement demande de redémarrer le site.
 */
import forge from "../../forge.config.json";

type Meta = { id: string; required?: boolean; pages?: string[] };

const metas = import.meta.glob<Meta>("../modules/*/module.json", { eager: true, import: "default" });
// Chargés seulement au démarrage (synchronisation de l'admin), pas à chaque page
const seeds = import.meta.glob<{ collections?: { slug: string }[] }>("../modules/*/seed.json", { import: "default" });

const idDe = (chemin: string) => chemin.split("/").at(-2) ?? "";
const MODULES = new Map(Object.entries(metas).map(([chemin, m]) => [idDe(chemin), m]));
const presents = new Set<string>(forge.modules);
const reglages: Record<string, boolean> = (forge as { actifs?: Record<string, boolean> }).actifs ?? {};

/** Valeur du .env (au démarrage du serveur, sinon celle vue par Vite en développement) */
function variable(nom: string): string | undefined {
	return (typeof process !== "undefined" ? process.env[nom] : undefined) ?? (import.meta.env as Record<string, string | undefined>)[nom];
}

const oui = (v: string) => !/^(false|0|non|no|off)$/i.test(v.trim());

/** Le module est-il présent dans le projet et allumé ? */
export function moduleActif(id: string): boolean {
	if (!presents.has(id) || !MODULES.has(id)) return false;
	if (MODULES.get(id)?.required) return true;
	const env = variable(`MODULE_${id.toUpperCase()}`);
	if (env !== undefined && env !== "") return oui(env);
	return reglages[id] ?? true;
}

/** Modules présents dans le projet mais éteints */
export function modulesEteints(): string[] {
	return [...presents].filter((id) => MODULES.has(id) && !moduleActif(id));
}

/** Début d'adresse (français) des pages de chaque module : /blog, /agenda, /devis, /newsletter */
const prefixes: [string, string][] = [...MODULES.values()].flatMap((m) =>
	(m.pages ?? []).filter((p) => !p.startsWith("[")).map((p) => [`/${p.replace(/\.astro$/, "")}`, m.id] as [string, string]),
);

/** Module auquel appartient une adresse française (« /blog/mon-article » → « blog »), sinon null */
export function moduleDeChemin(chemin: string): string | null {
	const propre = chemin.split(/[?#]/)[0];
	for (const [prefixe, id] of prefixes) if (propre === prefixe || propre.startsWith(`${prefixe}/`)) return id;
	return null;
}

/** Faux si l'adresse mène à une page d'un module éteint (liens du menu, boutons, plan du site) */
export function cheminActif(chemin: string | null | undefined): boolean {
	if (!chemin || !chemin.startsWith("/")) return true;
	const id = moduleDeChemin(chemin);
	return !id || moduleActif(id);
}

/** Rubriques de l'admin de chaque module optionnel */
export async function rubriquesDesModules(): Promise<Map<string, string[]>> {
	const res = new Map<string, string[]>();
	for (const [chemin, charger] of Object.entries(seeds)) {
		const id = idDe(chemin);
		if (presents.has(id) && !MODULES.get(id)?.required) res.set(id, ((await charger()).collections ?? []).map((c) => c.slug));
	}
	return res;
}

/** Ancien nom, gardé pour compatibilité : le module est présent et allumé */
export const hasModule = moduleActif;
export const forgeConfig = forge as { client: string; modules: string[]; actifs?: Record<string, boolean> };

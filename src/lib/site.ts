import { getMenu, getSiteSettings } from "emdash";
import { cheminActif } from "./modules";
import { langue, LANGUE_DEFAUT, MULTILINGUE } from "./langue";

/** Menu dans la langue de la page ; à défaut, celui de la langue par défaut */
async function menu(nom: string) {
	const m = await menuLangue(nom);
	// Liens vers les pages d'un module éteint retirés (ex. « Blog » quand MODULE_BLOG=false)
	return m ? { ...m, items: filtrer(m.items ?? []) } : m;
}

async function menuLangue(nom: string) {
	if (!MULTILINGUE) return getMenu(nom);
	const m = await getMenu(nom, { locale: langue() });
	return m?.items?.length || langue() === LANGUE_DEFAUT ? m : getMenu(nom, { locale: LANGUE_DEFAUT });
}

type Lien = { url?: string | null; children?: Lien[] };
function filtrer<T extends Lien>(items: T[]): T[] {
	return items.filter((it) => cheminActif(it.url)).map((it) => (it.children ? { ...it, children: filtrer(it.children) } : it));
}

const DEFAULT_TITLE = "Mon site";

/** Identité du site + menus, pour le layout */
export async function getSite() {
	const [settings, primary, footer] = await Promise.all([getSiteSettings(), menu("primary"), menu("footer")]);
	return {
		title: settings?.title?.trim() || DEFAULT_TITLE,
		tagline: settings?.tagline?.trim() ?? "",
		logo: settings?.logo?.url ? settings.logo : null,
		favicon: settings?.favicon?.url ?? null,
		separator: settings?.seo?.titleSeparator?.trim() || "—",
		menu: primary?.items ?? [],
		footerMenu: footer?.items ?? [],
	};
}

export type Site = Awaited<ReturnType<typeof getSite>>;

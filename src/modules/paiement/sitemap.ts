/** Page de la boutique (dans la langue en cours : /boutique, /en/shop), ajoutée au sitemap.xml du site quand le module est allumé */
import { lien } from "../../lib/langue";

export async function sitemapUrls() {
	return [{ loc: lien("/boutique") }];
}

/** Page de réservation (dans la langue en cours : /reservation, /en/booking…), ajoutée au sitemap.xml du site quand le module est allumé */
import { lien } from "../../lib/langue";

export async function sitemapUrls() {
	return [{ loc: lien("/reservation") }];
}

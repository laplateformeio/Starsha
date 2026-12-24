/**
 * POST /paiement/acheter (formulaire « Acheter » / « S'abonner » de la boutique, module paiement)
 * → page de paiement Stripe. En cas de problème : retour à la boutique avec le message.
 * Contrôle d'origine et limite de demandes : middleware.
 */
import type { APIRoute } from "astro";
import { lien } from "../../lib/langue";
import { acheter } from "../../modules/paiement/data";

export const prerender = false;

export const POST: APIRoute = async ({ request, url, redirect }) => {
	let produit = "";
	try {
		produit = String((await request.formData()).get("produit") ?? "").slice(0, 100);
	} catch {}
	const origine = process.env.SITE_URL || url.origin;
	const r = await acheter(produit, origine);
	if ("url" in r) return redirect(r.url, 303);
	return redirect(`${lien("/boutique")}?erreur=${r.erreur}`, 303);
};

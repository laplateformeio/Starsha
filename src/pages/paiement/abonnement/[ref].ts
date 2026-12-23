/**
 * GET /paiement/abonnement/<référence>?c=<clé> — espace abonné Stripe (module paiement) :
 * carte bancaire, factures, résiliation. Lien personnel envoyé par e-mail avec l'abonnement.
 * À activer une fois dans Stripe : Paramètres › Billing › Portail client.
 */
import type { APIRoute } from "astro";
import { lien } from "../../../lib/langue";
import { espaceAbonne } from "../../../modules/paiement/data";

export const prerender = false;

export const GET: APIRoute = async ({ params, url, redirect }) => {
	const adresse = await espaceAbonne(String(params.ref ?? ""), url.searchParams.get("c") ?? "", process.env.SITE_URL || url.origin);
	if (adresse) return redirect(adresse, 303);
	return redirect(`${lien("/boutique")}?erreur=espace`, 303);
};

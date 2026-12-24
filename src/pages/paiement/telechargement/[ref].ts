/**
 * GET /paiement/telechargement/<référence>?c=<clé> — fichier acheté (module paiement).
 * Lien personnel envoyé par e-mail après le paiement, valable N jours (réglages de la boutique),
 * plus valable après un remboursement. L'adresse du fichier dans la médiathèque n'est jamais montrée.
 */
import type { APIRoute } from "astro";
import { telecharger } from "../../../modules/paiement/data";

export const prerender = false;

export const GET: APIRoute = ({ params, url, locals }) =>
	telecharger(locals as any, String(params.ref ?? ""), url.searchParams.get("c") ?? "", process.env.SITE_URL || url.origin);

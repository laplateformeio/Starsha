/**
 * POST /paiement/webhook — notifications de Stripe (module paiement), pour tout le site :
 * boutique, abonnements et acomptes des réservations. Adresse à déclarer dans Stripe › Développeurs › Webhooks.
 * La signature (STRIPE_WEBHOOK_SECRET) prouve que l'appel vient bien de Stripe (exempté du contrôle
 * d'origine et de la limite de demandes dans le middleware).
 * Chaque module qui encaisse a un fichier stripe.ts avec traiterEvenementStripe : un module retiré
 * (forge remove) disparaît simplement de la liste.
 */
import type { APIRoute } from "astro";
import { evenementStripe, paiementActif } from "../../lib/stripe";

export const prerender = false;

type Traitement = (evenement: { type: string; data: { object: any } }, locals: { emdash?: any }, origine: string) => Promise<boolean>;
const modules = import.meta.glob<{ traiterEvenementStripe: Traitement }>("../../modules/*/stripe.ts");

const json = (corps: unknown, status = 200) => Response.json(corps, { status, headers: { "Cache-Control": "no-store" } });

export const POST: APIRoute = async ({ request, locals, url }) => {
	if (!paiementActif()) return json({ error: "Paiement en ligne non configuré." }, 404);
	const signature = request.headers.get("stripe-signature");
	if (!signature) return json({ error: "Signature manquante." }, 400);
	let evenement: ReturnType<typeof evenementStripe>;
	try {
		evenement = evenementStripe(await request.text(), signature);
	} catch {
		return json({ error: "Signature invalide." }, 400);
	}
	const origine = process.env.SITE_URL || url.origin;
	try {
		for (const charger of Object.values(modules)) {
			const { traiterEvenementStripe } = await charger();
			if (await traiterEvenementStripe(evenement as any, locals as any, origine)) break;
		}
		return json({ received: true });
	} catch (err) {
		console.error("[paiement] notification Stripe non traitée :", err);
		// 500 : Stripe renverra la notification plus tard
		return json({ error: "Erreur temporaire." }, 500);
	}
};

/**
 * Notifications de Stripe pour les réservations (appelé par /paiement/webhook, module paiement) :
 * paiement reçu → réservation confirmée ; page de paiement expirée → place libérée.
 * Renvoie true si la notification concernait une réservation.
 */
import { paiementAbandonne, paiementRecu } from "./data";

export async function traiterEvenementStripe(evenement: { type: string; data: { object: any } }, locals: { emdash?: any }, origine: string) {
	const session = evenement.data.object as { id: string; metadata?: Record<string, string> | null };
	const cle = session?.metadata?.reservation;
	if (!cle || !evenement.type.startsWith("checkout.session.")) return false;
	if (evenement.type === "checkout.session.completed" || evenement.type === "checkout.session.async_payment_succeeded") {
		await paiementRecu(locals, session as any, origine);
	} else if (evenement.type === "checkout.session.expired" || evenement.type === "checkout.session.async_payment_failed") {
		await paiementAbandonne(locals, cle, session.id);
	}
	return true;
}

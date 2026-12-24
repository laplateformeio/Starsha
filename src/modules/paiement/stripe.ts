/**
 * Notifications de Stripe pour la boutique (appelé par /paiement/webhook) :
 *   checkout.session.completed / async_payment_succeeded  → commande payée
 *   invoice.paid                                         → renouvellement d'abonnement
 *   invoice.payment_failed                               → prélèvement refusé
 *   customer.subscription.deleted                        → abonnement résilié
 * Renvoie true si la notification concernait la boutique.
 */
import { STATUTS, commandePayee, renouvellement, statutAbonnement } from "./data";

const idDe = (v: unknown) => (typeof v === "string" ? v : typeof (v as { id?: unknown })?.id === "string" ? String((v as { id: string }).id) : "");

export async function traiterEvenementStripe(evenement: { type: string; data: { object: any } }, locals: { emdash?: any }, origine: string) {
	const objet = evenement.data.object ?? {};
	switch (evenement.type) {
		case "checkout.session.completed":
		case "checkout.session.async_payment_succeeded":
			if (!objet.metadata?.produit) return false;
			await commandePayee(locals, objet, origine);
			return true;
		case "invoice.paid":
			return renouvellement(locals, objet);
		case "invoice.payment_failed":
			return statutAbonnement(locals, idDe(objet.parent?.subscription_details?.subscription) || idDe(objet.subscription), STATUTS.echec, origine);
		case "customer.subscription.deleted":
			return statutAbonnement(locals, idDe(objet.id), STATUTS.resilie, origine);
		default:
			return false;
	}
}

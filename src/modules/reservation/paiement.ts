/**
 * Module réservation — acompte ou paiement complet d'une prestation (module paiement allumé).
 * Le socle Stripe (clés, client, signature des notifications) est dans src/lib/stripe.ts.
 *
 * Parcours : la réservation est créée « Paiement en attente » (la place est gardée 30 min),
 * le visiteur paie sur la page Stripe (Checkout), puis Stripe prévient le site (webhook signé) :
 * payé → « Confirmée » + e-mails ; session expirée → « Annulée » (place libérée).
 */
export { euros, paiementActif, stripe, stripeConfigure, stripeEnTest } from "../../lib/stripe";

/** Durée de la page de paiement Stripe (minimum imposé par Stripe : 30 min) */
export const DUREE_PAIEMENT_S = 30 * 60;
/** Au-delà, une réservation « Paiement en attente » ne garde plus sa place, même sans nouvelle de Stripe */
export const DELAI_PLACE_GARDEE_MS = (DUREE_PAIEMENT_S + 5 * 60) * 1000;

export type ModePaiement = "aucun" | "complet" | "acompte";

export function modePaiement(valeur: unknown): ModePaiement {
	return valeur === "Paiement complet" ? "complet" : valeur === "Acompte" ? "acompte" : "aucun";
}

/**
 * Montant à payer en ligne, en centimes (null : pas de paiement en ligne possible).
 * Il faut un prix fixe supérieur à zéro ; l'acompte est un pourcentage (1 à 99 %) arrondi au centime.
 */
export function montantEnLigne(p: { mode: ModePaiement; prixType: unknown; prix: unknown; acompte?: unknown }): number | null {
	if (p.mode === "aucun" || p.prixType !== "Prix fixe") return null;
	const euros = Number(p.prix);
	if (!Number.isFinite(euros) || euros <= 0) return null;
	const total = Math.round(euros * 100);
	if (!Number.isSafeInteger(total) || total < 50) return null; // Stripe : 0,50 € minimum
	if (p.mode === "complet") return total;
	const pourcent = Math.min(99, Math.max(1, Math.round(Number(p.acompte) || 30)));
	const acompte = Math.round((total * pourcent) / 100);
	return acompte >= 50 ? acompte : null;
}


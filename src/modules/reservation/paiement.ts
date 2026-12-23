/**
 * Module réservation — paiement en ligne avec Stripe (compte Stripe du client).
 *
 * Repris du projet laforge-booking (payment.ts), sans Stripe Connect : les clés du compte
 * du client sont dans le .env de son site, jamais dans l'admin ni dans Git.
 *   STRIPE_SECRET_KEY=sk_live_…        (sk_test_… pour tester)
 *   STRIPE_WEBHOOK_SECRET=whsec_…      (Stripe › Développeurs › Webhooks, adresse /reservation/api/stripe-webhook)
 *
 * Parcours : la réservation est créée « Paiement en attente » (la place est gardée 30 min),
 * le visiteur paie sur la page Stripe (Checkout), puis Stripe prévient le site (webhook signé) :
 * payé → « Confirmée » + e-mails ; session expirée → « Annulée » (place libérée).
 */
import Stripe from "stripe";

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

const variable = (nom: string) => {
	const v = process.env[nom] ?? (import.meta.env as Record<string, string | undefined>)[nom];
	return typeof v === "string" ? v.trim() : "";
};

/** Clés Stripe présentes et au bon format */
export function stripeConfigure() {
	return /^sk_(test|live)_/.test(variable("STRIPE_SECRET_KEY")) && variable("STRIPE_WEBHOOK_SECRET").startsWith("whsec_");
}

/** Mode test (clé sk_test_…) : à signaler dans l'admin */
export const stripeEnTest = () => variable("STRIPE_SECRET_KEY").startsWith("sk_test_");

let client: Stripe | null = null;
export function stripe(): Stripe {
	if (!stripeConfigure()) throw new Error("Paiement en ligne non configuré (STRIPE_SECRET_KEY et STRIPE_WEBHOOK_SECRET dans .env)");
	// STRIPE_API_URL : tests seulement (faux serveur Stripe en local, ex. http://localhost:12111) ; jamais en production
	const api = variable("STRIPE_API_URL") ? new URL(variable("STRIPE_API_URL")) : null;
	client ??= new Stripe(
		variable("STRIPE_SECRET_KEY"),
		api ? { host: api.hostname, port: Number(api.port) || undefined, protocol: api.protocol.replace(":", "") as "http" | "https" } : undefined,
	);
	return client;
}

/** Événement Stripe vérifié (signature du webhook) ; lève une erreur si la signature est fausse */
export function evenementStripe(corps: string, signature: string) {
	return stripe().webhooks.constructEvent(corps, signature, variable("STRIPE_WEBHOOK_SECRET"));
}

/** « 13,50 € » */
export const euros = (centimes: number, locale = "fr-FR") =>
	new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(centimes / 100);

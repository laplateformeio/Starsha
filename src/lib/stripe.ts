/**
 * Socle Stripe du template (paiement en ligne) : clés, client, signature des notifications.
 *
 * Compte Stripe DU CLIENT (pas de Stripe Connect) : clés dans le .env de son site, jamais dans
 * l'admin ni dans Git.
 *   STRIPE_SECRET_KEY=sk_live_…        (sk_test_… pour tester)
 *   STRIPE_WEBHOOK_SECRET=whsec_…      (Stripe › Développeurs › Webhooks, adresse https://<site>/paiement/webhook)
 *
 * Le paiement en ligne n'existe que si le module « paiement » est allumé ET que les clés sont là
 * (paiementActif). Utilisé par la boutique (module paiement) et par la réservation (acomptes).
 */
import Stripe from "stripe";
import { moduleActif } from "./modules";

const variable = (nom: string) => {
	const v = process.env[nom] ?? (import.meta.env as Record<string, string | undefined>)[nom];
	return typeof v === "string" ? v.trim() : "";
};

/** Clés Stripe présentes et au bon format */
export function stripeConfigure() {
	return /^sk_(test|live)_/.test(variable("STRIPE_SECRET_KEY")) && variable("STRIPE_WEBHOOK_SECRET").startsWith("whsec_");
}

/** Paiement en ligne possible : module paiement allumé et clés Stripe présentes */
export const paiementActif = () => moduleActif("paiement") && stripeConfigure();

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

/**
 * Module paiement — fonctions sans dépendance (testées dans paiement.test.ts).
 */
type Data = Record<string, any>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** « 39,90 » / 39.9 → 3990 centimes ; 0 si vide ou négatif */
export const centimes = (v: unknown) => {
	const n = typeof v === "string" ? Number(v.replace(",", ".")) : Number(v);
	return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};

export type Vente = "unique" | "mensuel" | "annuel";
export type Nature = "service" | "livraison" | "fichier";

export const venteDe = (v: unknown): Vente => (v === "Abonnement mensuel" ? "mensuel" : v === "Abonnement annuel" ? "annuel" : "unique");
export const natureDe = (v: unknown): Nature => (v === "Objet à livrer" ? "livraison" : v === "Fichier à télécharger" ? "fichier" : "service");

/** Stock : vide = illimité ; nombre ≥ 0 sinon */
export function lireStock(v: unknown): number | null {
	if (v === null || v === undefined || v === "") return null;
	const n = Number(v);
	return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
}

/** Adresse de livraison d'une session Stripe, sur plusieurs lignes */
export function adresseLivraison(session: Data): string {
	const s: Data | null = session.collected_information?.shipping_details ?? session.shipping_details ?? null;
	if (!s?.address) return "";
	const a = s.address;
	return [s.name, a.line1, a.line2, [a.postal_code, a.city].filter(Boolean).join(" "), a.state, a.country].filter((x) => str(x)).join("\n");
}

/** Case à cocher lue dans la base (true, ou 1 selon le chemin d'écriture) */
export const coche = (v: unknown) => v === true || v === 1 || v === "1";

const txt = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * Colis payé à préparer : achat payé, ou abonnement avec livraison (box), première échéance comme
 * renouvellements. Un abonnement résilié ou en échec de paiement depuis a quand même payé ce colis-là.
 */
export function colisPaye(d: Data) {
	if (!txt(d.adresse_livraison)) return false;
	const statut = txt(d.statut);
	if (txt(d.type) === "Achat") return statut === "Payé";
	return txt(d.type) === "Abonnement" && statut !== "Remboursé";
}

/** Colis payé pas encore marqué « Envoyé » */
export const aEnvoyer = (d: Data) => colisPaye(d) && !coche(d.envoye);

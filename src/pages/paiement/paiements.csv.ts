/**
 * /paiement/paiements.csv — tous les paiements pour Excel (module paiement).
 * Réservé à l'admin connecté (Éditeur et plus). Cellules protégées contre l'injection de formules.
 */
import type { APIRoute } from "astro";
import { getCollectionSysteme } from "../../lib/contenus";
import { celluleCsv } from "../../lib/securite";

export const prerender = false;

const texte = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
const ms = (v: unknown) => (v instanceof Date ? v.getTime() : Date.parse(String(v ?? "")) || 0);

export const GET: APIRoute = async ({ locals }) => {
	const user = (locals as any).user;
	if (!user || (user.role ?? 0) < 40) return new Response("Connectez-vous à l'administration pour exporter les paiements.", { status: 403 });
	const { entries } = await getCollectionSysteme("paiements", { limit: 10000 });
	const fiches = (entries as any[]).map((e) => (e.data ?? {}) as Record<string, unknown>).sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
	const lignes = [
		["Date", "Type", "Produit", "Montant (€)", "Statut", "Nom", "E-mail", "Téléphone", "Adresse de livraison", "Envoyé", "Référence Stripe"],
		...fiches.map((d) => [
			ms(d.createdAt) ? new Date(ms(d.createdAt)).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : "",
			texte(d.type),
			texte(d.produit),
			(Number(d.montant) || 0).toFixed(2).replace(".", ","),
			texte(d.statut),
			texte(d.nom),
			texte(d.email),
			texte(d.telephone),
			texte(d.adresse_livraison).split("\n").join(", "),
			d.envoye === true || d.envoye === 1 ? "Oui" : "",
			texte(d.stripe_paiement) || texte(d.stripe_abonnement) || texte(d.reference),
		]),
	];
	const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
	return new Response("\uFEFF" + lignes.map((l) => l.map(celluleCsv).join(";")).join("\r\n"), {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="paiements-${jour}.csv"`,
			"Cache-Control": "private, no-store",
		},
	});
};

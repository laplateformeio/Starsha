/**
 * /reservation/reservations.csv — toutes les réservations pour Excel (module reservation).
 * Réservé à l'admin connecté (Éditeur et plus). Bouton « Exporter (Excel) » de la page Gestion des réservations.
 * Cellules protégées contre l'injection de formules (celluleCsv).
 */
import type { APIRoute } from "astro";
import { getCollectionSysteme } from "../../lib/contenus";
import { celluleCsv } from "../../lib/securite";

export const prerender = false;

const texte = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));

export const GET: APIRoute = async ({ locals }) => {
	const user = (locals as any).user;
	if (!user || (user.role ?? 0) < 40) return new Response("Connectez-vous à l'administration pour exporter les réservations.", { status: 403 });
	const { entries } = await getCollectionSysteme("reservations", { status: "published", limit: 5000 });
	const fiches = (entries as any[])
		.map((e) => ({ d: (e.data ?? {}) as Record<string, unknown>, creee: e.data?.createdAt }))
		.sort((a, b) => `${texte(b.d.date)} ${texte(b.d.heure)}`.localeCompare(`${texte(a.d.date)} ${texte(a.d.heure)}`));
	const lignes = [
		["Date", "Heure", "Statut", "Prestation", "Nom", "E-mail", "Téléphone", "Lieu", "Adresse (à domicile)", "Message", "Reçue le"],
		...fiches.map(({ d, creee }) => [
			texte(d.date).split("-").reverse().join("/"),
			texte(d.heure),
			texte(d.statut),
			texte(d.prestation_nom),
			texte(d.nom),
			texte(d.email),
			texte(d.telephone),
			texte(d.lieu),
			texte(d.adresse),
			texte(d.message),
			creee ? new Date(creee).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : "",
		]),
	];
	const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
	return new Response("\uFEFF" + lignes.map((l) => l.map(celluleCsv).join(";")).join("\r\n"), {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="reservations-${jour}.csv"`,
			"Cache-Control": "private, no-store",
		},
	});
};

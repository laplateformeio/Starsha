/**
 * /donnees/export.json?email=… — tout ce que le site garde sur une personne (droit d'accès), à lui envoyer.
 * Réservé à l'admin connecté (Éditeur et plus, comme les exports des réservations). Bouton « Exporter » de Données personnelles › Demandes des personnes.
 */
import type { APIRoute } from "astro";
import { exporter } from "../../modules/donnees/serveur";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
	const user = (locals as any).user;
	if (!user || (user.role ?? 0) < 40) return new Response("Connectez-vous à l'administration pour exporter ces données.", { status: 403 });
	const email = (url.searchParams.get("email") ?? "").trim().toLowerCase();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return new Response("Adresse e-mail invalide.", { status: 400 });
	const donnees = await exporter(email);
	const nom = `donnees-${email.replace(/[^a-z0-9@._-]/g, "_")}-${new Date().toISOString().slice(0, 10)}.json`;
	return new Response(JSON.stringify(donnees, null, 2), {
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Content-Disposition": `attachment; filename="${nom}"`,
			"Cache-Control": "private, no-store",
			"X-Robots-Tag": "noindex",
		},
	});
};

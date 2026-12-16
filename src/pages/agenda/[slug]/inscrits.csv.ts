/**
 * /agenda/<slug>/inscrits.csv(?date=2027-03-15) — liste des inscrits à ouvrir dans Excel.
 * Réservé aux personnes connectées à l'admin (rôle Éditeur ou plus).
 */
import type { APIRoute } from "astro";
import { celluleCsv } from "../../../lib/securite";
import { decodeSlug } from "emdash";
import { getEvenement } from "../../../modules/agenda/data";
import { getInscriptions } from "../../../modules/agenda/inscriptions";

export const prerender = false;
const ROLE_EDITEUR = 40;

export const GET: APIRoute = async ({ params, locals, url }) => {
	const user = (locals as any).user;
	if (!user || (user.role ?? 0) < ROLE_EDITEUR) return new Response("Connectez-vous à l'administration pour voir les inscrits.", { status: 403 });
	const slug = decodeSlug(params.slug);
	const { evenement: e } = slug ? await getEvenement(slug) : { evenement: null };
	if (!e) return new Response("Événement introuvable", { status: 404 });
	const cle = url.searchParams.get("date");
	const liste = (await getInscriptions(e.slug)).filter((i) => !cle || i.cle === cle);
	const lignes = [
		["Date", "Nom", "E-mail", "Téléphone", "Personnes", "Statut", "Inscrit le"],
		...liste.map((i) => [
			i.cle.split("-").reverse().join("/"),
			i.nom,
			i.email,
			i.telephone,
			i.personnes,
			i.statut,
			i.creeLe ? i.creeLe.toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : "",
		]),
	];
	// « ; » et BOM : Excel en français ouvre le fichier directement avec les bons accents
	const csv = "﻿" + lignes.map((l) => l.map(celluleCsv).join(";")).join("\r\n");
	return new Response(csv, {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="inscrits-${e.slug}${cle ? `-${cle}` : ""}.csv"`,
			"Cache-Control": "private, no-store",
		},
	});
};

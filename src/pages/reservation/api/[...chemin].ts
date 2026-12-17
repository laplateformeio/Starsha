/**
 * API du formulaire de réservation (module reservation).
 *
 * Mêmes adresses et mêmes réponses que l'API Payload du projet laforge-booking :
 * son formulaire React (src/components/reservation) fonctionne sans changement de fond.
 *   GET  /reservation/api/globals/booking-settings         réglages publics du formulaire
 *   GET  /reservation/api/booking-services                 prestations { docs: [...] }
 *   GET  /reservation/api/booking-availability?where[service][equals]=<id>   horaires { docs: [...] }
 *   GET  /reservation/api/booking/slots?service=<id>&date=AAAA-MM-JJ       créneaux libres + jeton
 *   POST /reservation/api/booking                          réservation
 * Mode Demande (son formulaire RequestProvider) :
 *   GET  /reservation/api/demande/slots?publicService=<id>&date=AAAA-MM-JJ   créneaux des horaires d'ouverture
 *   POST /reservation/api/demande                          demande (contenu identique à celui envoyé au webhook)
 */
import type { APIRoute } from "astro";
import { demander, getCreneaux, getCreneauxDemande, getPrestations, getReglages, reserver } from "../../../modules/reservation/data";
import { lien, t } from "../../../lib/langue";

export const prerender = false;

const json = (corps: unknown, status = 200) =>
	new Response(JSON.stringify(corps), {
		status,
		headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
	});

export const GET: APIRoute = async ({ params, url }) => {
	try {
		switch (params.chemin) {
			case "globals/booking-settings": {
				const r = await getReglages();
				return json({
					enabled: r.ouvert,
					title: r.titre || undefined,
					privacyUrl: lien("/politique-de-confidentialite"),
					autoConfirm: r.confirmationAuto,
					appointmentModes: r.lieux,
					minDelayDays: r.delaiMin,
					maxAdvanceDays: r.delaiMax,
					timeZone: "Europe/Paris",
				});
			}
			case "booking-services": {
				const prestations = await getPrestations();
				return json({
					docs: prestations.map((p) => ({
						id: p.id,
						title: p.titre,
						description: p.description || undefined,
						durationMinutes: p.duree,
						price: p.prix || undefined,
						priceAmount: p.prixMontant,
						paymentRequired: false,
						capacityPerSlot: p.places,
						active: true,
						exceptions: p.exceptions,
					})),
				});
			}
			case "booking-availability": {
				const id = url.searchParams.get("where[service][equals]") ?? "";
				const prestation = (await getPrestations()).find((p) => p.id === id);
				return json({ docs: prestation?.disponibilites ?? [] });
			}
			case "booking/slots": {
				const res = await getCreneaux(url.searchParams.get("service") ?? "", url.searchParams.get("date") ?? "");
				return "erreur" in res ? json({ error: res.erreur }, res.statut) : json(res);
			}
			case "demande/slots": {
				const res = await getCreneauxDemande(url.searchParams.get("publicService") ?? "", url.searchParams.get("date") ?? "");
				return "erreur" in res ? json({ error: res.erreur }, res.statut) : json(res);
			}
		}
		return json({ error: t("Page introuvable.") }, 404);
	} catch (err) {
		console.error("[reservation] erreur :", err);
		return json({ error: t("Impossible de charger les réservations pour le moment.") }, 500);
	}
};

export const POST: APIRoute = async ({ params, request, locals, url }) => {
	if (params.chemin !== "booking" && params.chemin !== "demande") return json({ error: t("Page introuvable.") }, 404);
	let corps: unknown;
	try {
		corps = await request.json();
	} catch {
		return json({ error: t("Demande invalide.") }, 400);
	}
	if (!corps || typeof corps !== "object" || Array.isArray(corps)) return json({ error: t("Demande invalide.") }, 400);
	try {
		const traiter = params.chemin === "demande" ? demander : reserver;
		const { statut, corps: reponse } = await traiter(locals as any, corps as Record<string, unknown>, url.origin);
		return json(reponse, statut);
	} catch (err) {
		console.error("[reservation] erreur :", err);
		return json({ error: t("La réservation n'a pas pu être enregistrée.") }, 500);
	}
};

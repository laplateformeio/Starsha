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
 *   GET  /reservation/api/agenda/<clé>.ics                 fichier « Ajouter à mon agenda » d'une réservation
 *   POST /reservation/api/stripe-webhook                   notifications de Stripe (signature vérifiée)
 * Mode Demande (son formulaire RequestProvider) :
 *   GET  /reservation/api/demande/slots?publicService=<id>&date=AAAA-MM-JJ   créneaux des horaires d'ouverture
 *   POST /reservation/api/demande                          demande (contenu identique à celui envoyé au webhook)
 */
import type { APIRoute } from "astro";
import { getImage } from "astro:assets";
import { mediaUrl } from "../../../lib/media";
import { euros, evenementStripe, stripeConfigure } from "../../../modules/reservation/paiement";
import { agendaReservation, paiementAbandonne, paiementRecu, demander, getCreneaux, getCreneauxDemande, getPrestations, getReglages, reserver } from "../../../modules/reservation/data";
import { analyser, lien, locale, t } from "../../../lib/langue";

export const prerender = false;

/**
 * Chemin après /reservation/api/, lu dans l'adresse : en anglais (/en/booking/api/…), le middleware
 * réécrit vers cette route mais Astro garde les paramètres de l'adresse d'origine.
 */
function cheminApi(url: URL) {
	const fr = analyser(url.pathname)?.cheminFr ?? url.pathname;
	return fr.replace(/^\/reservation\/api\/?/, "");
}

/** « Acompte à régler en ligne : 13,50 € » / « À régler en ligne : 45,00 € » */
const payerMaintenant = (mode: string, centimes: number) =>
	mode === "acompte"
		? t("Acompte à régler en ligne : {montant}", { montant: euros(centimes, locale()) })
		: t("À régler en ligne : {montant}", { montant: euros(centimes, locale()) });

const json = (corps: unknown, status = 200) =>
	new Response(JSON.stringify(corps), {
		status,
		headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
	});

/** Vignette (128 px) de la photo d'une prestation ; l'image d'origine si l'optimisation n'est pas possible */
async function vignette(image: Record<string, any> | null, origine: string) {
	const src = mediaUrl(image);
	if (!src) return undefined;
	try {
		const petite = await getImage({ src: new URL(src, origine).href, width: 128, height: 128, fit: "cover", format: "webp", inferSize: false });
		return petite.src;
	} catch {
		return src;
	}
}

export const GET: APIRoute = async ({ url }) => {
	const chemin = cheminApi(url);
	try {
		const agenda = chemin.match(/^agenda\/([0-9a-f-]{36})\.ics$/i);
		if (agenda) {
			const fichier = await agendaReservation(agenda[1], url.origin);
			if (!fichier) return json({ error: t("Réservation introuvable.") }, 404);
			return new Response(fichier, {
				headers: {
					"Content-Type": "text/calendar; charset=utf-8",
					"Content-Disposition": 'attachment; filename="rendez-vous.ics"',
					"Cache-Control": "no-store",
				},
			});
		}
		switch (chemin) {
			case "globals/booking-settings": {
				const r = await getReglages();
				return json({
					enabled: r.ouvert,
					title: r.titre || undefined,
					privacyUrl: lien("/politique-de-confidentialite"),
					autoConfirm: r.confirmationAuto,
					appointmentModes: r.lieux,
					splitName: r.prenomNom,
					requestOnly: r.mode === "demande",
					messageLabel: r.messageLibelle || undefined,
					messagePlaceholder: r.messageAide || undefined,
					placeLabel: r.lieuAffiche || undefined,
					practicalInfo: r.infosPratiques,
					minDelayDays: r.delaiMin,
					maxAdvanceDays: r.delaiMax,
					timeZone: "Europe/Paris",
				});
			}
			case "booking-services": {
				const reglagesPaiement = await getReglages();
				const prestations = (await getPrestations(reglagesPaiement)).map((p) =>
					// Paiement en ligne : seulement en mode Agenda du site (une demande n'est pas encore un rendez-vous)
					reglagesPaiement.mode === "agenda" ? p : { ...p, aPayer: null },
				);
				const vignettes = await Promise.all(prestations.map((p) => vignette(p.image, url.origin)));
				return json({
					docs: prestations.map((p, i) => ({
						id: p.id,
						title: p.titre,
						tagline: p.accroche || undefined,
						image: vignettes[i],
						description: p.description || undefined,
						durationMinutes: p.duree,
						price: p.prix || undefined,
						priceAmount: p.prixMontant,
						paymentRequired: p.aPayer != null,
						payNow: p.aPayer != null ? payerMaintenant(p.paiement, p.aPayer) : undefined,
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

export const POST: APIRoute = async ({ request, locals, url }) => {
	const chemin = cheminApi(url);
	if (chemin === "stripe-webhook") return webhookStripe(request, locals, url);
	if (chemin !== "booking" && chemin !== "demande") return json({ error: t("Page introuvable.") }, 404);
	let corps: unknown;
	try {
		corps = await request.json();
	} catch {
		return json({ error: t("Demande invalide.") }, 400);
	}
	if (!corps || typeof corps !== "object" || Array.isArray(corps)) return json({ error: t("Demande invalide.") }, 400);
	try {
		const traiter = chemin === "demande" ? demander : reserver;
		const { statut, corps: reponse } = await traiter(locals as any, corps as Record<string, unknown>, url.origin);
		return json(reponse, statut);
	} catch (err) {
		console.error("[reservation] erreur :", err);
		return json({ error: t("La réservation n'a pas pu être enregistrée.") }, 500);
	}
};

/**
 * Notifications de Stripe : paiement reçu → réservation confirmée ; page de paiement expirée → place libérée.
 * La signature (STRIPE_WEBHOOK_SECRET) prouve que l'appel vient bien de Stripe.
 */
async function webhookStripe(request: Request, locals: unknown, url: URL) {
	if (!stripeConfigure()) return json({ error: "Paiement en ligne non configuré." }, 404);
	const signature = request.headers.get("stripe-signature");
	if (!signature) return json({ error: "Signature manquante." }, 400);
	let evenement: ReturnType<typeof evenementStripe>;
	try {
		evenement = evenementStripe(await request.text(), signature);
	} catch {
		return json({ error: "Signature invalide." }, 400);
	}
	try {
		const session = evenement.data.object as { id: string; payment_status?: string | null; amount_total?: number | null; payment_intent?: unknown; metadata?: Record<string, string> | null };
		if (evenement.type === "checkout.session.completed" || evenement.type === "checkout.session.async_payment_succeeded") {
			await paiementRecu(locals as any, session, process.env.SITE_URL || url.origin);
		} else if (evenement.type === "checkout.session.expired" || evenement.type === "checkout.session.async_payment_failed") {
			await paiementAbandonne(locals as any, session.metadata?.reservation ?? "");
		}
		return json({ received: true });
	} catch (err) {
		console.error("[reservation] notification Stripe non traitée :", err);
		// 500 : Stripe renverra la notification plus tard
		return json({ error: "Erreur temporaire." }, 500);
	}
}

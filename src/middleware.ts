/**
 * 1. Langue de la requête : /en/about → la page « /a-propos » affichée en anglais.
 *    Sans le module multilingue, tout passe tel quel en français.
 *    Les envois de formulaires (POST) gardent leur adresse française et précisent ?langue=en.
 * 2. Formulaires publics (POST hors admin) : refus s'ils viennent d'un autre site,
 *    limite d'envois par adresse IP (voir src/lib/securite.ts).
 * 3. Modules éteints (src/lib/modules.ts) : leurs pages répondent « page introuvable » ;
 *    au démarrage, leurs rubriques sont masquées dans l'admin (src/lib/modules-admin.ts).
 * (L'en-tête technique « Server-Timing » est ajouté par EmDash après ce middleware :
 *  le retirer au reverse proxy en production, voir README.)
 */
import type { APIContext, MiddlewareNext } from "astro";
import { defineMiddleware } from "astro:middleware";
import { analyser, avecContexte, LANGUE_DEFAUT, LANGUES, t } from "./lib/langue";
import { adresseIp, limiteAtteinte, origineAutorisee } from "./lib/securite";
import { cheminActif } from "./lib/modules";
import { synchroniserAdmin } from "./lib/modules-admin";

const page = (texte: string, status: number, langue: string) =>
	new Response(`<!doctype html><html lang="${langue}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${texte}</title><p style="font:1.1rem/1.5 system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem">${texte}</p><p style="font:1rem system-ui;max-width:36rem;margin:0 auto;padding:0 1rem"><a href="javascript:history.back()">← ${t("Retour")}</a></p></html>`, {
		status,
		headers: { "Content-Type": "text/html; charset=utf-8", ...(status === 429 ? { "Retry-After": "600" } : {}) },
	});

export const onRequest = defineMiddleware(async (ctx, next) => {
	await synchroniserAdmin();
	return traiter(ctx, next);
});

function traiter(ctx: APIContext, next: MiddlewareNext) {
	const chemin = ctx.url.pathname;
	if (chemin.startsWith("/_")) return next();

	const trouve = analyser(chemin);
	const demandee = ctx.url.searchParams.get("langue");
	const code = trouve?.langue ?? (demandee && LANGUES.includes(demandee) ? demandee : LANGUE_DEFAUT);

	// Adresse française (/en/booking/api/… → /reservation/api/…)
	const cheminFr = trouve?.cheminFr ?? chemin;

	return avecContexte({ langue: code, chemin }, async () => {
		// Page d'un module éteint : page introuvable
		if (!cheminActif(cheminFr)) {
			const introuvable = await next("/404");
			return new Response(introuvable.body, { status: 404, headers: introuvable.headers });
		}
		// Notifications de Stripe (module paiement) : signature vérifiée par la route, pas de limite
		const webhook = cheminFr === "/paiement/webhook";
		if (ctx.request.method === "POST" && !webhook) {
			// Formulaire en JavaScript (réservation) : refus en JSON, affiché dans le formulaire
			const refus = (message: string, statut: number) =>
				cheminFr.startsWith("/reservation/api/") ? Response.json({ error: message }, { status: statut }) : page(message, statut, code);
			if (!origineAutorisee(ctx.request, ctx.url)) return refus(t("Ce formulaire doit être envoyé depuis le site."), 403);
			if (limiteAtteinte(adresseIp(ctx.request, () => ctx.clientAddress), chemin))
				return refus(t("Trop de demandes en peu de temps. Merci de réessayer dans quelques minutes."), 429);
		}
		return trouve ? next(trouve.cheminFr + ctx.url.search) : next();
	});
}

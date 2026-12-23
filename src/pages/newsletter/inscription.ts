/** POST /newsletter/inscription — formulaire du bloc <Newsletter /> (module newsletter). */
import type { APIRoute } from "astro";
import { abonner, getBlocNewsletter } from "../../modules/newsletter/data";
import { cheminSur } from "../../lib/securite";

export const prerender = false;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const POST: APIRoute = async ({ request, locals, redirect, url }) => {
	const f = await request.formData();
	// Retour sur la page d'origine (chemin du site seulement)
	const [chemin, ancre = "newsletter"] = cheminSur(f.get("retour")).split("#");
	const retour = (etat: string) => redirect(`${chemin}?newsletter=${etat}#${ancre}`, 303);

	if (String(f.get("site_web") ?? "").trim()) return retour("ok"); // robot
	const email = String(f.get("email") ?? "").trim().toLowerCase().slice(0, 200);
	if (!EMAIL.test(email) || f.get("accord") !== "oui") return retour("erreur-champs");

	try {
		// Preuve du consentement (RGPD) : date, texte exact de la case cochée, page
		const { texteAccord } = await getBlocNewsletter();
		const consentement = `${new Date().toISOString()} · case cochée « ${texteAccord} » · formulaire newsletter, page ${chemin}`;
		return retour(await abonner(locals as any, { email, source: chemin, consentement }, url.origin));
	} catch (err) {
		console.error("[newsletter] erreur d'inscription :", err);
		return retour("erreur");
	}
};

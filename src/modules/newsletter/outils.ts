/**
 * Branchement vers l'outil de newsletter du client (réglé par La Forge dans le fichier .env).
 *
 *   NEWSLETTER_OUTIL=brevo    + BREVO_API_KEY=…  + BREVO_LISTE=12        (numéro de la liste Brevo)
 *   NEWSLETTER_OUTIL=resend   + RESEND_API_KEY=… (+ RESEND_SEGMENT=…    facultatif)
 *   (vide)                    → les abonnés restent seulement dans l'admin (export Excel)
 *
 * Chaque inscription est envoyée à l'outil dès que le visiteur valide le formulaire.
 * Pour ajouter un outil : écrire une fonction comme `brevo` ci-dessous et l'ajouter à OUTILS.
 */
const env = (nom: string): string => {
	const v = (globalThis as any).process?.env?.[nom] ?? (import.meta.env as Record<string, string | undefined>)[nom];
	return typeof v === "string" ? v.trim() : "";
};

type Abonne = { email: string };
type Outil = {
	nom: string;
	inscrire: (a: Abonne) => Promise<void>;
	desinscrire: (a: Abonne) => Promise<void>;
	/** Effacement complet du contact (droit à l'effacement, page Données personnelles) */
	supprimer: (a: Abonne) => Promise<void>;
};

async function appel(url: string, init: RequestInit, outil: string) {
	const r = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
	if (!r.ok && r.status !== 204) throw new Error(`${outil} a répondu ${r.status} : ${(await r.text()).slice(0, 300)}`);
}

const brevo: Outil = {
	nom: "Brevo",
	async inscrire({ email }) {
		const liste = Number(env("BREVO_LISTE"));
		await appel(
			"https://api.brevo.com/v3/contacts",
			{
				method: "POST",
				headers: { "api-key": env("BREVO_API_KEY"), "content-type": "application/json", accept: "application/json" },
				body: JSON.stringify({
					email,
					updateEnabled: true,
					emailBlacklisted: false,
					...(liste ? { listIds: [liste] } : {}),
				}),
			},
			"Brevo",
		);
	},
	async desinscrire({ email }) {
		await appel(
			`https://api.brevo.com/v3/contacts/${encodeURIComponent(email)}?identifierType=email_id`,
			{
				method: "PUT",
				headers: { "api-key": env("BREVO_API_KEY"), "content-type": "application/json" },
				body: JSON.stringify({ emailBlacklisted: true }),
			},
			"Brevo",
		);
	},
	async supprimer({ email }) {
		await appel(`https://api.brevo.com/v3/contacts/${encodeURIComponent(email)}?identifierType=email_id`, { method: "DELETE", headers: { "api-key": env("BREVO_API_KEY") } }, "Brevo").catch((err) => {
			// Contact absent de Brevo : rien à effacer
			if (!/ 404 /.test(String(err?.message))) throw err;
		});
	},
};

const resend: Outil = {
	nom: "Resend",
	async inscrire({ email }) {
		const segment = env("RESEND_SEGMENT");
		await appel(
			"https://api.resend.com/contacts",
			{
				method: "POST",
				headers: { authorization: `Bearer ${env("RESEND_API_KEY")}`, "content-type": "application/json" },
				body: JSON.stringify({ email, unsubscribed: false, ...(segment ? { segments: [{ id: segment }] } : {}) }),
			},
			"Resend",
		);
	},
	async desinscrire({ email }) {
		await appel(
			`https://api.resend.com/contacts/${encodeURIComponent(email)}`,
			{
				method: "PATCH",
				headers: { authorization: `Bearer ${env("RESEND_API_KEY")}`, "content-type": "application/json" },
				body: JSON.stringify({ unsubscribed: true }),
			},
			"Resend",
		);
	},
	async supprimer({ email }) {
		await appel(`https://api.resend.com/contacts/${encodeURIComponent(email)}`, { method: "DELETE", headers: { authorization: `Bearer ${env("RESEND_API_KEY")}` } }, "Resend").catch((err) => {
			if (!/ 404 /.test(String(err?.message))) throw err;
		});
	}
};

const OUTILS: Record<string, { outil: Outil; cle: string }> = {
	brevo: { outil: brevo, cle: "BREVO_API_KEY" },
	resend: { outil: resend, cle: "RESEND_API_KEY" },
};

/** L'outil configuré, ou null (abonnés seulement dans l'admin) */
export function outilNewsletter(): Outil | null {
	const choix = OUTILS[env("NEWSLETTER_OUTIL").toLowerCase()];
	if (!choix) return null;
	if (!env(choix.cle)) {
		console.warn(`[newsletter] NEWSLETTER_OUTIL=${choix.outil.nom} mais ${choix.cle} est vide : abonnés gardés seulement dans l'admin.`);
		return null;
	}
	return choix.outil;
}

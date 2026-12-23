/**
 * Module newsletter.
 *
 *  1. Le visiteur remplit le bloc <Newsletter /> → il est tout de suite « Inscrit » dans
 *     admin › Abonnés newsletter, et son adresse est envoyée à l'outil du client
 *     (Brevo, Resend… voir outils.ts) s'il y en a un.
 *  2. E-mail de bienvenue (désactivable dans l'admin) avec un lien de désinscription.
 *  3. Ce lien → « Désinscrit » (ici et dans l'outil).
 *     Dans les newsletters elles-mêmes, c'est l'outil (Brevo, Resend) qui gère la désinscription.
 *
 * Le slug d'un abonné est un code secret : il sert dans le lien de désinscription.
 */
import type { ImageValue } from "emdash";
import { getCollectionSysteme, getEntreeSysteme, getEntreeTraduite } from "../../lib/contenus";
import { emdashServeur } from "../../lib/emdash-serveur";
import { getInfos } from "../infos/data";
import { outilNewsletter } from "./outils";
import { marqueEmail } from "../../lib/emails-marques";
import { langue, lien as adresse, t } from "../../lib/langue";

export const STATUTS = { inscrit: "Inscrit", desinscrit: "Désinscrit" } as const;

type Data = Record<string, any>;
type Locals = { emdash?: any };

export type BlocNewsletter = {
	titre: string;
	description: string;
	icone: string;
	image: ImageValue | null;
	texteBouton: string;
	texteAccord: string;
	bienvenue: boolean;
};

export async function getBlocNewsletter(): Promise<BlocNewsletter> {
	const { entry } = await getEntreeTraduite("newsletter", "bloc");
	const d = (entry?.data ?? {}) as Data;
	return {
		titre: d.title || t("Newsletter"),
		description: d.description || "",
		icone: d.icone || "Aucune",
		image: d.image ?? null,
		texteBouton: d.texte_bouton || t("Je m'abonne"),
		texteAccord: d.texte_accord || t("J'accepte de recevoir la newsletter. Je peux me désinscrire à tout moment."),
		bienvenue: d.email_bienvenue !== false,
	};
}

export type Abonne = { id: string; code: string; email: string; statut: string; source: string; synchro: string; creeLe: Date | null };

const versAbonne = (e: any): Abonne => ({
	id: String(e.data?.id ?? e.id),
	code: e.id,
	email: String(e.data?.title ?? ""),
	statut: String(e.data?.statut ?? STATUTS.inscrit),
	source: String(e.data?.source ?? ""),
	synchro: String(e.data?.synchro ?? ""),
	creeLe: e.data?.createdAt ? new Date(e.data.createdAt) : null,
});

export async function getAbonnes(): Promise<Abonne[]> {
	const { entries } = await getCollectionSysteme("abonnes", { status: "published", limit: 10000, orderBy: { created_at: "asc" } });
	return (entries as any[]).map(versAbonne);
}

async function trouverParEmail(email: string) {
	const { entries } = await getCollectionSysteme("abonnes", { status: "published", limit: 5, where: { title: email } });
	return (entries as any[]).map(versAbonne)[0] ?? null;
}

export async function trouverParCode(code: string) {
	if (!code || !/^[\w-]{10,}$/.test(code)) return null;
	const { entry } = await getEntreeSysteme("abonnes", code);
	return entry ? versAbonne(entry) : null;
}

async function envoyer(locals: Locals, message: { to: string; subject: string; text: string; replyTo?: string }) {
	const email = emdashServeur(locals).email;
	if (!email || (typeof email.isAvailable === "function" && !email.isAvailable())) {
		console.warn("[newsletter] aucun envoi d'e-mails configuré (admin › Paramètres › E-mail) : e-mail non envoyé à", message.to);
		return false;
	}
	try {
		await email.send(message, "newsletter");
		return true;
	} catch (err) {
		console.error("[newsletter] e-mail non envoyé :", err);
		return false;
	}
}

const lien = (origine: string, chemin: string, code: string) => new URL(`${adresse(chemin)}?code=${encodeURIComponent(code)}`, origine).href;

/**
 * Inscription depuis le formulaire : inscrit tout de suite, sans confirmation (simple opt-in, légal en France :
 * case non cochée par défaut + preuve gardée dans « consentement »). L'e-mail de bienvenue contient le lien
 * de désinscription (« vous n'êtes pas à l'origine de cette inscription ? »).
 */
export async function abonner(locals: Locals, demande: { email: string; source: string; consentement?: string }, origine: string): Promise<"ok" | "deja" | "erreur"> {
	const serveur = emdashServeur(locals);
	const existant = await trouverParEmail(demande.email);
	if (existant?.statut === STATUTS.inscrit) return "deja";

	let abonne: Abonne;
	if (existant) {
		// Désinscrit qui revient
		abonne = { ...existant, statut: STATUTS.inscrit };
	} else {
		const code = crypto.randomUUID();
		const res = await serveur.handleContentCreate("abonnes", {
			slug: code,
			status: "published",
			data: { title: demande.email, statut: STATUTS.inscrit, source: demande.source, synchro: "", consentement: demande.consentement ?? "" },
		});
		if (!res?.success) {
			console.error("[newsletter] abonné non enregistré :", res?.error);
			return "erreur";
		}
		const cree = await trouverParCode(code);
		if (!cree) return "erreur";
		abonne = cree;
	}
	const synchro = await synchroniser(locals, abonne, "inscrire");
	await serveur.handleContentUpdate("abonnes", abonne.id, { data: { statut: STATUTS.inscrit, source: demande.source, synchro, ...(demande.consentement ? { consentement: demande.consentement } : {}) } });

	const bloc = await getBlocNewsletter();
	if (bloc.bienvenue) {
		const infos = await getInfos();
		const nomSite = infos.nomCommercial || new URL(origine).host;
		await envoyer(locals, {
			to: abonne.email,
			replyTo: infos.email || undefined,
			subject: t("Bienvenue dans la newsletter — {site}", { site: nomSite }),
			text: [
				t("Bonjour,"),
				"",
				t("Merci de votre inscription : vous recevrez nos prochaines nouvelles."),
				marqueEmail("newsletter-bienvenue", langue()),
				"",
				t("Vous n'êtes pas à l'origine de cette inscription, ou vous changez d'avis ? Désinscription : {lien}", { lien: lien(origine, "/newsletter/desinscription", abonne.code) }),
				"",
				nomSite,
			].join("\n"),
		});
	}
	return "ok";
}

async function synchroniser(locals: Locals, a: Abonne, action: "inscrire" | "desinscrire") {
	const outil = outilNewsletter();
	if (!outil) return "";
	try {
		await outil[action]({ email: a.email });
		return `${outil.nom} : ${action === "inscrire" ? "ajouté" : "désinscrit"} le ${new Date().toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}`;
	} catch (err) {
		console.error(`[newsletter] ${outil.nom} :`, err);
		return `${outil.nom} : ERREUR le ${new Date().toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} — à ajouter à la main (${String((err as Error).message).slice(0, 120)})`;
	}
}

/** Désinscription */
export async function desinscrire(locals: Locals, a: Abonne) {
	if (a.statut === STATUTS.desinscrit) return;
	const synchro = a.statut === STATUTS.inscrit ? await synchroniser(locals, a, "desinscrire") : a.synchro;
	await emdashServeur(locals).handleContentUpdate("abonnes", a.id, { data: { statut: STATUTS.desinscrit, synchro } });
}

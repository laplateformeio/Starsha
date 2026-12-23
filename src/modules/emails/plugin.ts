/**
 * Plugin « E-mails » (module emails, toujours allumé) : met en page TOUS les e-mails du site
 * juste avant l'envoi (hook email:beforeSend) — réservations, boutique, agenda, newsletter,
 * formulaires de contact et de devis, maintenance.
 * Les demandes des formulaires partent à l'e-mail de « Informations de l'entreprise » (celui du
 * moment : l'admin des formulaires n'a pas de réglage pour l'adresse de notification).
 *
 * Réglages du client : admin › E-mails (logo, couleur, signature, texte du bas, petits mots).
 * Par défaut : logo et coordonnées de « Informations de l'entreprise », couleur principale du site
 * (module apparence, sinon --color-primaire de src/styles/global.css, passée par astro.config.mjs).
 * Les e-mails de connexion de l'admin (liens magiques, invitations) ne passent pas par ici (EmDash
 * les protège de tous les plugins).
 * En cas de problème, l'e-mail part quand même, en texte simple (jamais bloqué).
 */
import { definePlugin } from "emdash";
import { MARQUE_EMAIL } from "../../lib/emails-marques";
import { isHex, texteSur } from "../../lib/couleurs";
import { completerTexte, franciserFormulaire, versHtml, type Identite, type Reglages } from "./mise-en-forme";

type Donnees = Record<string, any>;
type Item = { id: string; locale?: string | null; slug?: string | null; data: Donnees };
type Ctx = {
	content?: { list: (c: string, o?: Record<string, unknown>) => Promise<{ items: Item[] }> };
	site?: { name?: string; url?: string };
	log: { warn: (m: string, d?: unknown) => void };
};
type Options = { couleur?: string; langueDefaut?: string };

const texte = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export const INTROS = [
	"reservation-recue",
	"reservation-confirmee",
	"reservation-rappel",
	"reservation-annulee",
	"commande",
	"abonnement",
	"commande-envoyee",
	"inscription-agenda",
	"newsletter-bienvenue",
] as const;

async function lister(ctx: Ctx, collection: string): Promise<Item[]> {
	try {
		return (await ctx.content?.list(collection, { limit: 20 }))?.items ?? [];
	} catch {
		return []; // module retiré, collection absente
	}
}

/** La fiche dans la langue voulue, sinon celle de la langue par défaut */
const fiche = (items: Item[], langue: string, defaut: string) =>
	items.find((i) => i.locale === langue)?.data ?? items.find((i) => !i.locale || i.locale === defaut)?.data ?? items[0]?.data ?? {};

const urlMedia = (img: Donnees | null | undefined, base: string) => {
	if (!img || typeof img !== "object") return null;
	const chemin = texte(img.src) || (img.meta?.storageKey || img.id ? `/_emdash/api/media/file/${img.meta?.storageKey ?? img.id}` : "");
	if (!chemin) return null;
	try {
		return new URL(chemin, base).href;
	} catch {
		return null;
	}
};

export function createPlugin(options: Options = {}) {
	const defaut = options.langueDefaut || "fr";
	return definePlugin({
		id: "forge-emails",
		version: "1.0.0",
		displayName: "E-mails",
		capabilities: ["content:read", "hooks.email-events:register"],
		hooks: {
			"email:beforeSend": {
				handler: async (event, routeCtx) => {
					const ctx = routeCtx as unknown as Ctx;
					let message = event.message;
					if (event.source === "emdash-forms" && /^(New submission|Daily digest): /.test(message.subject)) {
						// Demandes des formulaires de contact et de devis → e-mail actuel de l'entreprise
						// (Informations de l'entreprise) : l'admin des formulaires ne permet pas de le changer.
						const email = texte(fiche(await lister(ctx, "infos"), defaut, defaut).email);
						if (email.includes("@")) message = { ...message, to: email };
						// Écrits en anglais par EmDash : en français
						if (defaut === "fr") message = { ...message, ...franciserFormulaire(message) };
					}
					// Déjà en HTML (e-mail préparé par un autre plugin, réponse automatique…) : on n'y touche pas
					if (message.html) return message;
					try {
						const [reglagesItems, infosItems, apparenceItems] = await Promise.all([
							lister(ctx, "reglages_emails"),
							lister(ctx, "infos"),
							lister(ctx, "apparence"),
						]);
						const r0 = fiche(reglagesItems, defaut, defaut);
						const infos = fiche(infosItems, defaut, defaut);
						const nom = texte(infos.nom_commercial) || ctx.site?.name || "";
						// Petits mots et signature : seulement ceux écrits dans la langue de l'e-mail (pas de
						// français dans un e-mail en anglais si la traduction n'est pas faite)
						const ficheLangue = (langue: string) =>
							langue === defaut ? fiche(reglagesItems, defaut, defaut) : (reglagesItems.find((i) => i.locale === langue)?.data ?? {});
						const reglages = (langue: string): Reglages => {
							const r = ficheLangue(langue);
							return {
								signature: texte(r.signature),
								intros: Object.fromEntries(INTROS.map((t) => [t, texte(r[`intro_${t.replace(/-/g, "_")}`])])),
							};
						};
						const { texte: corps, langue } = completerTexte(message.text, reglages, nom);
						const base = process.env.SITE_URL || ctx.site?.url || "http://localhost:4321";
						const app = fiche(apparenceItems, defaut, defaut);
						const couleur = [texte(r0.couleur), app.personnaliser ? texte(app.couleur_principale) : "", texte(options.couleur), "#b4471f"].find(isHex)!;
						const id: Identite = {
							nom,
							logo: urlMedia(r0.logo, base) ?? urlMedia(infos.logo, base),
							couleur,
							couleurTexte: texteSur(couleur),
							adresse: [texte(infos.adresse), [texte(infos.code_postal), texte(infos.ville)].filter(Boolean).join(" ")].filter(Boolean).join(", "),
							telephone: texte(infos.telephone),
							email: texte(infos.email),
							site: base.startsWith("http://localhost") ? undefined : base,
							pied: texte(ficheLangue(langue ?? defaut).pied),
						};
						return { ...message, text: corps, html: versHtml(corps, message.subject, id, langue ?? defaut) };
					} catch (err) {
						ctx.log.warn("E-mails : mise en page impossible, envoi en texte simple", { erreur: String((err as Error)?.message ?? err) });
						return { ...message, text: message.text.split("\n").filter((l) => !MARQUE_EMAIL.test(l.trim())).join("\n") };
					}
				},
			},
		},
	});
}

export default createPlugin;

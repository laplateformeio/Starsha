// @ts-check
/**
 * Configuration Astro — La Forge, template site vitrine.
 *
 * Deux cibles, même code :
 *   - node (défaut)        : dev local et serveur Node, base SQLite + images sur disque
 *   - cloudflare           : FORGE_TARGET=cloudflare → Workers + D1 + R2 (voir wrangler.jsonc)
 *
 * Les plugins EmDash sont activés selon les modules présents dans forge.config.json.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import emdash, { local } from "emdash/astro";

// Le .env du site dans process.env, aussi en local (pnpm dev) : EmDash lit l'envoi d'e-mails
// (EMAIL_SMTP_*), et le template ses clés, dans process.env. Une variable déjà définie (serveur,
// Docker) n'est jamais remplacée.
const fichierEnv = fileURLToPath(new URL("./.env", import.meta.url));
if (existsSync(fichierEnv)) process.loadEnvFile(fichierEnv);

const forge = JSON.parse(readFileSync(new URL("./forge.config.json", import.meta.url), "utf8"));
const hasModule = (/** @type {string} */ id) => forge.modules.includes(id);

/** Variables du .env (lues ici à la main : la config Astro est chargée avant le .env) */
const env = (() => {
	/** @type {Record<string, string>} */
	const vars = {};
	try {
		for (const ligne of readFileSync(new URL("./.env", import.meta.url), "utf8").split("\n")) {
			const m = ligne.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"#\r]*)"?/);
			if (m) vars[m[1]] = m[2].trim();
		}
	} catch {
		// pas de .env (ex. construction de l'image Docker)
	}
	return { ...vars, ...process.env };
})();
/** Interrupteur d'un module : MODULE_<ID> du .env, sinon forge.config.json › actifs, sinon allumé (voir src/lib/modules.ts) */
const moduleActif = (/** @type {string} */ id) => {
	if (!hasModule(id)) return false;
	const v = env[`MODULE_${id.toUpperCase()}`];
	if (v) return !/^(false|0|non|no|off)$/i.test(v);
	return forge.actifs?.[id] ?? true;
};
const target = process.env.FORGE_TARGET ?? "node";

/** Langues du site (module multilingue) : la première est la langue par défaut */
const langues = (() => {
	try {
		return JSON.parse(readFileSync(new URL("./src/modules/multilingue/langues.json", import.meta.url), "utf8")).ordre;
	} catch {
		return ["fr"];
	}
})();

/** Plugins EmDash requis par les modules actifs */
/** @type {import("emdash").PluginDescriptor<any>[]} */
const plugins = [];
/** Plugins déclarés dans les module.json des modules actifs (ex. contact, devis → plugin-forms) */
const pluginsDemandes = new Set(
	forge.modules.flatMap((/** @type {string} */ id) => {
		try {
			return JSON.parse(readFileSync(new URL(`./src/modules/${id}/module.json`, import.meta.url), "utf8")).plugins ?? [];
		} catch {
			return [];
		}
	}),
);
if (pluginsDemandes.has("@emdash-cms/plugin-forms")) {
	const { formsPlugin } = await import("@emdash-cms/plugin-forms");
	plugins.push(formsPlugin({ defaultSpamProtection: "honeypot" }));
}

// Mise en page de tous les e-mails (module emails, obligatoire) : logo, couleur, boutons, coordonnées,
// signature et petits mots réglés dans l'admin › E-mails. Couleur par défaut : --color-primaire du thème.
if (forge.modules.includes("emails")) {
	const css = readFileSync(new URL("./src/styles/global.css", import.meta.url), "utf8");
	const couleur = css.match(/--color-primaire:\s*(#[0-9a-fA-F]{6})\b/)?.[1];
	let langueDefaut = "fr";
	try {
		langueDefaut = JSON.parse(readFileSync(new URL("./src/modules/multilingue/langues.json", import.meta.url), "utf8")).ordre?.[0] ?? "fr";
	} catch {}
	plugins.push({
		id: "forge-emails",
		version: "1.0.0",
		entrypoint: fileURLToPath(new URL("./src/modules/emails/plugin.ts", import.meta.url)),
		options: { couleur, langueDefaut },
		capabilities: ["content:read", "hooks.email-events:register"],
	});
}

// Données personnelles (module donnees, obligatoire) : page « Demandes des personnes » (chercher, exporter,
// effacer les données d'une personne) dans le dossier Données personnelles, nettoyage automatique chaque nuit.
if (forge.modules.includes("donnees")) {
	const pageDonnees = { path: "/", label: "Demandes des personnes", icon: "user-focus", group: "Données personnelles" };
	plugins.push({
		id: "forge-donnees",
		version: "1.0.0",
		entrypoint: fileURLToPath(new URL("./src/modules/donnees/plugin.ts", import.meta.url)),
		options: {},
		capabilities: ["content:read"],
		adminPages: [pageDonnees],
	});
}

// « Demander une maintenance » dans l'admin (module maintenance, obligatoire).
// Adresse de La Forge : FORGE_EMAIL_MAINTENANCE dans le .env du site (jamais dans le code : le dépôt est public)
if (forge.modules.includes("maintenance")) {
	plugins.push({
		id: "forge-maintenance",
		version: "1.0.0",
		entrypoint: fileURLToPath(new URL("./src/modules/maintenance/plugin.ts", import.meta.url)),
		options: {},
		capabilities: ["email:send"],
		adminPages: [{ path: "/", label: "Demander une maintenance", icon: "inbox" }],
		adminWidgets: [{ id: "maintenance", size: "third", title: "Besoin d'aide ?" }],
	});
}

// Réservations (module reservation) : page « Gestion des réservations » de l'admin (à valider, planning,
// réglages selon le mode ; boutons vers Cal.com en mode Cal.com), encadré du tableau de bord,
// e-mail au visiteur quand le client confirme ou annule
if (moduleActif("reservation")) {
	// « group » : la page rejoint le dossier Réservations du menu (option connue de l'admin,
	// absente du type des descripteurs : objet à part pour éviter l'erreur de type)
	const pageReservations = { path: "/", label: "Gestion des réservations", icon: "calendar-check", group: "Réservations" };
	plugins.push({
		id: "forge-reservation",
		version: "1.0.0",
		entrypoint: fileURLToPath(new URL("./src/modules/reservation/plugin.ts", import.meta.url)),
		options: {},
		capabilities: ["email:send", "content:write"],
		adminPages: [pageReservations],
		adminWidgets: [{ id: "reservations", size: "third", title: "Réservations" }],
	});
}

// Paiements (module paiement) : page « Gestion des paiements » (colis à envoyer, tous les paiements,
// rembourser, résilier un abonnement, export) dans le dossier Boutique, encadré du tableau de bord
if (moduleActif("paiement")) {
	const pagePaiements = { path: "/", label: "Gestion des paiements", icon: "credit-card", group: "Boutique" };
	plugins.push({
		id: "forge-paiement",
		version: "1.0.0",
		entrypoint: fileURLToPath(new URL("./src/modules/paiement/plugin.ts", import.meta.url)),
		options: {},
		capabilities: ["email:send", "content:write"],
		adminPages: [pagePaiements],
		adminWidgets: [{ id: "paiements", size: "third", title: "Boutique" }],
	});
}

// Sélecteur de couleur dans l'admin (sections des pages, module apparence)
{
	const { colorPlugin } = await import("@emdash-cms/plugin-color");
	plugins.push(colorPlugin());
}

let adapter;
let database;
let storage;

if (target === "cloudflare") {
	const { default: cloudflare } = await import("@astrojs/cloudflare");
	const { d1, r2 } = await import("@emdash-cms/cloudflare");
	adapter = cloudflare();
	database = d1({ binding: "DB", session: "auto", coalesce: true });
	storage = r2({ binding: "MEDIA" });
	// E-mails via Cloudflare Email Sending (binding "EMAIL" dans wrangler.jsonc)
	if (process.env.FORGE_CF_EMAIL === "1") {
		const { cloudflareEmail } = await import("@emdash-cms/cloudflare/plugins");
		// Expéditeur obligatoire (adresse vérifiée chez Cloudflare) : EMAIL_SMTP_FROM_EMAIL / EMAIL_SMTP_FROM_NAME du .env
		plugins.push(cloudflareEmail({ from: { email: process.env.EMAIL_SMTP_FROM_EMAIL ?? "", name: process.env.EMAIL_SMTP_FROM_NAME } }));
	}
} else {
	const { default: node } = await import("@astrojs/node");
	const { sqlite } = await import("emdash/db");
	adapter = node({ mode: "standalone" });
	database = sqlite({ url: "file:./data/data.db" });
	storage = local({ directory: "./data/uploads", baseUrl: "/_emdash/api/media/file" });
}

export default defineConfig({
	output: "server",
	adapter,
	site: process.env.SITE_URL,
	// Plusieurs langues : EmDash propose les traductions dans l'admin ; les adresses /en/… sont gérées par src/middleware.ts
	...(langues.length > 1 && moduleActif("multilingue") ? { i18n: { defaultLocale: langues[0], locales: langues, routing: "manual" } } : {}),
	image: { layout: "constrained", responsiveStyles: true },
	vite: { plugins: [tailwindcss()] },
	integrations: [
		react(),
		emdash({
			database,
			storage,
			plugins,
			// Administration aux couleurs de La Forge, en français
			admin: {
				siteName: forge.client,
				footerLabel: "La Forge",
				locales: ["fr"],
				// Menus d'EmDash inutiles pour nos clients (toujours accessibles par leur adresse, ex. /_emdash/admin/redirects)
				hiddenNavItems: ["calendar", "comments", "redirects", "widgets", "sections", "bylines", "import"],
			},
		}),
	],
	devToolbar: { enabled: false },
});

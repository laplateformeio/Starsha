/**
 * Plugin « Données personnelles » (module donnees, toujours allumé).
 *
 * Page « Demandes des personnes » de l'admin (dossier Données personnelles) :
 *   - chercher une personne par son e-mail : tout ce que le site garde sur elle (réservations,
 *     inscriptions, newsletter, paiements, messages des formulaires) ;
 *   - « Exporter » : fichier à lui envoyer (droit d'accès) ;
 *   - « Tout effacer » : suppression définitive (droit à l'effacement), sauf les paiements
 *     (obligation comptable : gardés, sans téléphone ni adresse).
 * Tâche de chaque nuit « nettoyage » : suppression des données plus anciennes que les durées
 * réglées dans Données personnelles › Durées de conservation.
 */
import { definePlugin } from "emdash";
import { dureeTexte } from "./registre";
import { chercher, effacer, lireReglagesDonnees, purger } from "./serveur";

type Bloc = Record<string, unknown>;
type Ctx = {
	request?: Request;
	cron?: { schedule: (nom: string, o: { schedule: string }) => Promise<void>; list: () => Promise<{ name: string }[]> };
	log: { info?: (m: string, d?: unknown) => void; error: (m: string, d?: unknown) => void };
};

const TACHE = "nettoyage";
let programme = false;
async function programmer(ctx: Ctx) {
	if (programme || !ctx.cron) return;
	const taches = await ctx.cron.list();
	if (!taches.some((t) => t.name === TACHE)) await ctx.cron.schedule(TACHE, { schedule: "@daily" });
	programme = true;
}

const LIBELLES: Record<string, string> = {
	date: "Date", heure: "Heure", prestation_nom: "Prestation", statut: "Statut", date_evenement: "Date", title: "Inscription",
	source: "Page", consentement: "Preuve de l'accord", created_at: "Date", produit: "Produit", montant: "Montant (€)",
};
const texte = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const valeur = (cle: string, v: unknown) => {
	const s = texte(v);
	if (/^\d{4}-\d{2}-\d{2}/.test(s) && /date|created/.test(cle)) return s.slice(0, 10).split("-").reverse().join("/");
	return s.length > 60 ? `${s.slice(0, 57)}…` : s;
};

async function page(ctx: Ctx, email = "", message?: Bloc): Promise<Bloc[]> {
	const { durees } = await lireReglagesDonnees();
	const origine = ctx.request ? new URL(ctx.request.url).origin : "";
	const blocs: Bloc[] = [
		{ type: "header", text: "Demandes des personnes" },
		{
			type: "context",
			text: "Une personne vous demande quelles données vous avez sur elle, ou de les effacer ? Cherchez-la par son adresse e-mail. Vous devez lui répondre sous un mois.",
		},
	];
	if (message) blocs.push(message);
	blocs.push({
		type: "form",
		block_id: "recherche",
		fields: [{ type: "text_input", action_id: "email", label: "Adresse e-mail de la personne", initial_value: email }],
		submit: { label: "Chercher", action_id: "chercher" },
	});
	if (email) blocs.push(...(await resultats(email, origine)));
	blocs.push(
		{ type: "divider" },
		{
			type: "context",
			text: `Suppression automatique chaque nuit : réservations ${dureeTexte(durees.reservations)} après le rendez-vous, inscriptions ${dureeTexte(durees.inscriptions)} après l'événement, paiements ${dureeTexte(durees.paiements)}, désinscrits de la newsletter ${durees.desinscrits ? `${durees.desinscrits} jours après` : "tout de suite"}, corbeille au bout de 30 jours. Messages des formulaires : durée réglée sur chaque formulaire (admin › Forms). Pour changer : Données personnelles › Durées de conservation.`,
		},
		{ type: "actions", elements: [{ type: "button", action_id: "nettoyer", label: "Nettoyer maintenant", value: "1" }] },
	);
	return blocs;
}

async function resultats(email: string, origine: string): Promise<Bloc[]> {
	const { stocks, soumissions } = await chercher(email);
	if (!stocks.length && !soumissions.length)
		return [{ type: "empty", title: "Aucune donnée pour cette adresse", description: "Le site ne garde rien sur cette personne (ou l'adresse est mal écrite). Vous pouvez le lui répondre." }];
	const blocs: Bloc[] = [];
	for (const { stock, lignes } of stocks) {
		blocs.push({ type: "section", text: `${stock.libelle} (${lignes.length})${stock.conserver ? ` — ${stock.conserver}` : ""}` });
		blocs.push({
			type: "table",
			columns: stock.resume.map((c) => ({ key: c, label: LIBELLES[c] ?? c.replace(/_/g, " ") })),
			rows: lignes.slice(0, 50).map((l) => Object.fromEntries(stock.resume.map((c) => [c, valeur(c, l[c])]))),
		});
	}
	if (soumissions.length) {
		blocs.push({ type: "section", text: `Messages des formulaires (${soumissions.length})` });
		blocs.push({
			type: "table",
			columns: [
				{ key: "date", label: "Date" },
				{ key: "formulaire", label: "Formulaire" },
				{ key: "extrait", label: "Message" },
			],
			rows: soumissions.slice(0, 50).map((s) => ({ date: valeur("date", s.date), formulaire: s.formulaire, extrait: valeur("message", s.donnees.message ?? Object.values(s.donnees).join(" · ")) })),
		});
	}
	const total = stocks.reduce((n, s) => n + s.lignes.length, 0) + soumissions.length;
	blocs.push({
		type: "actions",
		elements: [
			{ type: "link", label: "Exporter (fichier à envoyer à la personne)", target: { kind: "external", url: `${origine}/donnees/export.json?email=${encodeURIComponent(email)}` }, appearance: "secondary" },
			{
				type: "button",
				action_id: "effacer",
				label: "Tout effacer",
				style: "danger",
				value: email,
				confirm: {
					title: "Effacer définitivement ?",
					text: `${total} élément(s) concernant ${email} seront supprimés pour de bon (sauf les paiements, gardés pour la comptabilité). Impossible de revenir en arrière.`,
					confirm: "Tout effacer",
					deny: "Retour",
					style: "danger",
				},
			},
		],
	});
	return blocs;
}

/** Suppression d'un message par la route du plugin Formulaires (efface aussi les fichiers joints), avec la session de l'admin */
const supprimerMessage = (ctx: Ctx) => async (id: string) => {
	if (!ctx.request) return false;
	const origine = new URL(ctx.request.url).origin;
	const res = await fetch(`${origine}/_emdash/api/plugins/emdash-forms/submissions/delete`, {
		method: "POST",
		headers: { cookie: ctx.request.headers.get("cookie") ?? "", origin: origine, "content-type": "application/json", "x-emdash-request": "1" },
		body: JSON.stringify({ id }),
	});
	return res.ok;
};

export function createPlugin() {
	return definePlugin({
		id: "forge-donnees",
		version: "1.0.0",
		displayName: "Données personnelles",
		capabilities: ["content:read"],
		admin: { pages: [{ path: "/", label: "Demandes des personnes", icon: "user-focus", group: "Données personnelles" }] },
		routes: {
			admin: {
				// Éditeurs (rôle du client) compris : c'est lui qui répond aux demandes des personnes
				permission: "plugins:read",
				handler: async (routeCtx) => {
					const ctx = routeCtx as unknown as Ctx;
					try {
						await programmer(ctx);
						const action = (routeCtx.input ?? {}) as { type?: string; action_id?: string; value?: unknown; values?: Record<string, unknown> };
						if (action.type === "form_submit" && action.action_id === "chercher") {
							const email = texte(action.values?.email).toLowerCase();
							if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { blocks: await page(ctx, "", { type: "banner", variant: "error", title: "Adresse e-mail invalide", description: "Vérifiez l'adresse (ex. nom@exemple.fr)." }) };
							return { blocks: await page(ctx, email) };
						}
						if (action.type === "block_action" && action.action_id === "effacer") {
							const email = texte(action.value).toLowerCase();
							const bilan = await effacer(email, supprimerMessage(ctx));
							const supprimes = Object.entries(bilan.supprimes).map(([k, n]) => `${k} : ${n}`);
							if (bilan.messages) supprimes.push(`Messages des formulaires : ${bilan.messages}`);
							for (const outil of bilan.outils) supprimes.push(`contact effacé dans ${outil}`);
							const conserves = Object.entries(bilan.conserves).map(([k, n]) => `${k} : ${n} (gardés pour la comptabilité, sans téléphone ni adresse)`);
							ctx.log.info?.("Données personnelles : effacement", { supprimes, conserves, erreurs: bilan.erreurs });
							return {
								blocks: await page(ctx, "", {
									type: "banner",
									variant: bilan.erreurs ? "alert" : "default",
									title: bilan.erreurs ? "Effacement incomplet" : `Données de ${email} effacées`,
									description: [supprimes.length ? `Supprimé — ${supprimes.join(", ")}.` : "", conserves.length ? `Gardé — ${conserves.join(", ")}.` : "", bilan.outilEchec ? `${bilan.outilEchec} n'a pas répondu : l'inscription à la newsletter est gardée pour pouvoir réessayer.` : "", bilan.erreurs ? `${bilan.erreurs} élément(s) n'ont pas pu être effacés : recommencez, ou demandez une maintenance.` : "Vous pouvez confirmer à la personne que c'est fait."].filter(Boolean).join(" "),
								}),
							};
						}
						if (action.type === "block_action" && action.action_id === "nettoyer") {
							const total = await purger();
							const detail = Object.entries(total).map(([k, n]) => `${k} : ${n}`).join(", ");
							return { blocks: await page(ctx), toast: { message: detail ? `Nettoyage fait — supprimé : ${detail}.` : "Nettoyage fait : rien à supprimer.", type: "success" } };
						}
						return { blocks: await page(ctx) };
					} catch (err) {
						ctx.log.error("Données personnelles : page non affichée", { erreur: String((err as Error)?.message ?? err) });
						return { blocks: [{ type: "banner", variant: "error", title: "Page indisponible", description: "Rechargez la page. Si le problème continue, demandez une maintenance." }] };
					}
				},
			},
		},
		hooks: {
			"plugin:install": async (_event, ctx) => {
				await programmer(ctx as unknown as Ctx);
			},
			cron: async (event, ctx) => {
				if (event.name !== TACHE) return;
				const total = await purger();
				if (Object.keys(total).length) (ctx as unknown as Ctx).log.info?.("Données personnelles : nettoyage", total);
			},
		},
	});
}

export default createPlugin;

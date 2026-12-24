/**
 * Module données personnelles — côté serveur : chercher, exporter et effacer les données d'une
 * personne (droits d'accès et d'effacement), et nettoyage automatique selon les durées réglées.
 *
 * Passe par le « runtime » EmDash (base de données, suppression définitive), partagé par tout le
 * serveur : utilisable depuis une page comme depuis un plugin. Détail interne d'EmDash 1.7 :
 * à revérifier après une mise à jour d'EmDash (tests : page Données personnelles de l'admin).
 */
import { DUREES, STOCKS, dateLimite, lireDurees, type Durees, type Stock } from "./registre";

type Ligne = Record<string, any>;
const runtime = () => (globalThis as Record<symbol, any>)[Symbol.for("emdash:runtime-holder")]?.instance;
const table = (collection: string) => `ec_${collection}`;

function db() {
	const r = runtime();
	if (!r?.db) throw new Error("EmDash n'est pas prêt.");
	return r;
}

/** Les tables présentes (un module retiré n'a plus sa table) */
async function tablesPresentes(): Promise<Set<string>> {
	const r = db();
	const lignes = await r.db.selectFrom("sqlite_master" as any).select(["name"]).where("type", "=", "table").execute();
	return new Set(lignes.map((l: Ligne) => String(l.name)));
}

export async function lireReglagesDonnees(): Promise<{ durees: Durees; emailDroits: string }> {
	try {
		const r = db();
		const lignes: Ligne[] = await r.db.selectFrom(table("reglages_donnees") as any).selectAll().where("deleted_at", "is", null).execute();
		const d = lignes.find((l) => l.slug === "reglages") ?? lignes[0] ?? {};
		return { durees: lireDurees(d), emailDroits: typeof d.email_droits === "string" ? d.email_droits.trim() : "" };
	} catch {
		return { durees: { ...DUREES }, emailDroits: "" };
	}
}

export type Trouve = { stock: Stock; lignes: Ligne[] };
export type Soumission = { id: string; formulaire: string; date: string; donnees: Record<string, unknown>; meta?: Record<string, unknown> };

const emailValide = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;

/** Toutes les données d'une personne, par son adresse e-mail (corbeille comprise) */
export async function chercher(email: string): Promise<{ stocks: Trouve[]; soumissions: Soumission[] }> {
	const adresse = email.trim().toLowerCase();
	if (!emailValide(adresse)) return { stocks: [], soumissions: [] };
	const r = db();
	const presentes = await tablesPresentes();
	const stocks: Trouve[] = [];
	for (const stock of STOCKS) {
		if (!presentes.has(table(stock.collection))) continue;
		const lignes: Ligne[] = await r.db
			.selectFrom(table(stock.collection) as any)
			.selectAll()
			.where((eb: any) => eb(eb.fn("lower", [stock.email]), "=", adresse))
			.execute();
		if (lignes.length) stocks.push({ stock, lignes });
	}
	return { stocks, soumissions: await soumissionsDe(adresse) };
}

/** Messages des formulaires de contact et de devis (stockés par le plugin Formulaires) */
async function soumissionsDe(adresse: string): Promise<Soumission[]> {
	const r = db();
	try {
		const formulaires: Ligne[] = await r.db.selectFrom("_plugin_storage" as any).select(["id", "data"]).where("plugin_id", "=", "emdash-forms").where("collection", "=", "forms").execute();
		const noms = new Map(formulaires.map((f) => [String(f.id), String(JSON.parse(f.data)?.name ?? "")]));
		const lignes: Ligne[] = await r.db
			.selectFrom("_plugin_storage" as any)
			.select(["id", "data", "created_at"])
			.where("plugin_id", "=", "emdash-forms")
			.where("collection", "=", "submissions")
			// Pré-filtre large : % et _ (jokers de LIKE) remplacés par _ (= un caractère quelconque),
			// pour que lea_martin@… soit trouvée ; la vérification exacte ci-dessous écarte le reste
			.where((eb: any) => eb(eb.fn("lower", ["data"]), "like", `%${adresse.replace(/[%_]/g, "_")}%`))
			.execute();
		return lignes
			.map((l) => ({ l, d: JSON.parse(l.data) }))
			// Vérification exacte : l'adresse est bien la valeur d'un champ
			.filter(({ d }) => Object.values(d?.data ?? {}).some((v) => typeof v === "string" && v.trim().toLowerCase() === adresse))
			.map(({ l, d }) => ({ id: String(l.id), formulaire: noms.get(String(d.formId)) ?? "", date: String(d.createdAt ?? l.created_at ?? ""), donnees: d.data ?? {}, meta: d.meta }));
	} catch {
		return [];
	}
}

const TECHNIQUES = new Set(["id", "slug", "status", "author_id", "primary_byline_id", "version", "live_revision_id", "draft_revision_id", "translation_group", "scheduled_at", "published_at"]);

/** Export lisible (JSON) de tout ce qui concerne la personne — à lui transmettre (droit d'accès) */
export async function exporter(email: string) {
	const { stocks, soumissions } = await chercher(email);
	return {
		adresse: email.trim().toLowerCase(),
		exporte_le: new Date().toISOString(),
		donnees: Object.fromEntries(
			stocks.map(({ stock, lignes }) => [
				stock.libelle,
				lignes.map((l) => Object.fromEntries(Object.entries(l).filter(([k, v]) => !TECHNIQUES.has(k) && v !== null && v !== "" && !/^(stripe_|lien$|reservation_token|request_token)/.test(k)))),
			]),
		),
		...(soumissions.length ? { "Messages des formulaires": soumissions.map((s) => ({ formulaire: s.formulaire, date: s.date, ...s.donnees })) } : {}),
	};
}

/** Suppression définitive d'une fiche (corbeille puis suppression : rien ne reste) */
async function supprimer(collection: string, id: string) {
	const r = db();
	const fiche = await r.db.selectFrom(table(collection) as any).select(["deleted_at"]).where("id", "=", id).executeTakeFirst();
	if (fiche && !fiche.deleted_at) await r.handleContentDelete(collection, id);
	const res = await r.handleContentPermanentDelete(collection, id);
	return Boolean(res?.success);
}

export type Bilan = { supprimes: Record<string, number>; conserves: Record<string, number>; messages: number; erreurs: number; outils: string[]; outilEchec?: string };

/** Outil de newsletter (Brevo, Resend) du module newsletter, s'il est présent et configuré */
const modulesNewsletter = import.meta.glob<{ outilNewsletter: () => { nom: string; supprimer: (a: { email: string }) => Promise<void> } | null }>("../newsletter/outils.ts");
async function outilNewsletter() {
	const charger = Object.values(modulesNewsletter)[0];
	return charger ? (await charger()).outilNewsletter() : null;
}

/**
 * Effacement des données d'une personne (droit à l'effacement). Les paiements sont gardés
 * (obligation comptable) mais sans téléphone ni adresse de livraison.
 * supprimerMessage : suppression d'un message de formulaire (route du plugin Formulaires,
 * qui efface aussi les fichiers joints) — fournie par l'appelant, qui a la session de l'admin.
 */
export async function effacer(email: string, supprimerMessage?: (id: string) => Promise<boolean>): Promise<Bilan> {
	const { stocks, soumissions } = await chercher(email);
	const bilan: Bilan = { supprimes: {}, conserves: {}, messages: 0, erreurs: 0, outils: [] };
	const r = db();
	// Newsletter : effacé aussi dans l'outil (Brevo…), sinon la personne y resterait
	if (stocks.some((s) => s.stock.collection === "abonnes")) {
		const outil = await outilNewsletter().catch(() => null);
		if (outil) {
			try {
				await outil.supprimer({ email: email.trim().toLowerCase() });
				bilan.outils.push(outil.nom);
			} catch (err) {
				// L'abonné est gardé sur le site : sinon on ne pourrait plus réessayer de l'effacer dans l'outil
				console.error("[données] contact non effacé dans l'outil de newsletter :", err);
				bilan.erreurs++;
				bilan.outilEchec = outil.nom;
			}
		}
	}
	for (const { stock, lignes } of stocks) {
		if (stock.collection === "abonnes" && bilan.outilEchec) continue;
		for (const l of lignes) {
			try {
				if (stock.conserver) {
					await r.db.updateTable(table(stock.collection) as any).set({ telephone: null, adresse_livraison: null }).where("id", "=", l.id).execute();
					bilan.conserves[stock.libelle] = (bilan.conserves[stock.libelle] ?? 0) + 1;
				} else if (await supprimer(stock.collection, String(l.id))) {
					bilan.supprimes[stock.libelle] = (bilan.supprimes[stock.libelle] ?? 0) + 1;
				} else bilan.erreurs++;
			} catch (err) {
				console.error(`[données] ${stock.collection} ${l.id} non effacé :`, err);
				bilan.erreurs++;
			}
		}
	}
	for (const s of soumissions) {
		if (supprimerMessage && (await supprimerMessage(s.id).catch(() => false))) bilan.messages++;
		else bilan.erreurs++;
	}
	return bilan;
}

/**
 * Nettoyage automatique (tâche de chaque nuit) : supprime définitivement
 *  - les fiches plus anciennes que la durée réglée (date du rendez-vous, de l'événement, du paiement) ;
 *  - les abonnés désinscrits ;
 *  - les fiches de ces rubriques mises à la corbeille depuis plus de 30 jours (sauf les paiements,
 *    gardés 10 ans même à la corbeille).
 * Les messages des formulaires sont nettoyés par le plugin Formulaires (durée réglée sur chaque formulaire).
 */
export async function purger(maintenant = new Date()): Promise<Record<string, number>> {
	const { durees } = await lireReglagesDonnees();
	const r = db();
	const presentes = await tablesPresentes();
	const total: Record<string, number> = {};
	for (const stock of STOCKS) {
		if (!stock.purge || !presentes.has(table(stock.collection))) continue;
		const { colonne, duree, condition } = stock.purge;
		const limite = dateLimite(maintenant, durees[duree], duree === "desinscrits" ? "jours" : "mois");
		const corbeille = dateLimite(maintenant, 30, "jours");
		const requete = r.db
			.selectFrom(table(stock.collection) as any)
			.select(["id"])
			.where((eb: any) =>
				eb.or([
					// AAAA-MM-JJ… : la comparaison de texte suffit ; « < limite » = plus ancien
					condition
						? eb.and([eb(colonne, "<", limite), eb(condition.colonne, "=", condition.valeur)])
						: eb.and([eb(colonne, "<", limite), eb(colonne, "!=", "")]),
					// Corbeille vidée après 30 jours, sauf pour ce qui doit être gardé (paiements : 10 ans)
					...(stock.conserver ? [] : [eb.and([eb("deleted_at", "is not", null), eb("deleted_at", "<", corbeille)])]),
				]),
			);
		const lignes: Ligne[] = await requete.execute();
		for (const l of lignes) {
			try {
				if (await supprimer(stock.collection, String(l.id))) total[stock.libelle] = (total[stock.libelle] ?? 0) + 1;
			} catch (err) {
				console.error(`[données] nettoyage ${stock.collection} ${l.id} :`, err);
			}
		}
	}
	return total;
}

/** Durée de conservation des messages de chaque formulaire (réglée dans l'admin › Forms), avec son slug (« contact », « devis ») */
export async function dureesFormulaires(): Promise<{ slug: string; nom: string; jours: number }[]> {
	try {
		const r = db();
		const lignes: Ligne[] = await r.db.selectFrom("_plugin_storage" as any).select(["data"]).where("plugin_id", "=", "emdash-forms").where("collection", "=", "forms").execute();
		return lignes.map((l) => JSON.parse(l.data)).map((f) => ({ slug: String(f?.slug ?? ""), nom: String(f?.name ?? ""), jours: Number(f?.settings?.retentionDays) || 0 }));
	} catch {
		return [];
	}
}

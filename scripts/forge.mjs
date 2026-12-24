#!/usr/bin/env node
/**
 * forge — outil de gestion des modules du template La Forge.
 *
 *   pnpm forge list                    Liste les modules et leur état
 *   pnpm forge build-seed              Régénère seed/seed.json à partir des modules présents
 *   pnpm forge remove <id> [<id>…]     Supprime des modules (composants, schéma, démo) et les retire des pages
 *   pnpm forge reset-db                Efface la base locale et les médias (data.db, uploads/)
 *   pnpm forge setup-forms [url]       Crée les formulaires des modules (dev uniquement, serveur lancé)
 *   pnpm forge init                    reset-db + build-seed + seed (contenu de démo)
 *   pnpm forge langue <code>           Ajoute une langue au site (ex. es) : réglages, phrases à traduire, formulaires
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MODULES_DIR = join(ROOT, "src/modules");
const SRC_DIR = join(ROOT, "src");
const COMPONENTS_DIR = join(ROOT, "src/components");
const CONFIG_PATH = join(ROOT, "forge.config.json");
const SEED_DIR = join(ROOT, "seed");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p, v) => writeFileSync(p, JSON.stringify(v, null, "\t") + "\n");
const log = (...a) => console.log("•", ...a);
const fail = (msg) => {
	console.error(`✗ ${msg}`);
	process.exit(1);
};

function loadConfig() {
	return readJson(CONFIG_PATH);
}

/** Modules présents sur le disque, dans l'ordre de forge.config.json */
function loadModules() {
	const config = loadConfig();
	const onDisk = existsSync(MODULES_DIR)
		? readdirSync(MODULES_DIR, { withFileTypes: true })
				.filter((d) => d.isDirectory() && existsSync(join(MODULES_DIR, d.name, "module.json")))
				.map((d) => d.name)
		: [];
	const ordered = [...config.modules.filter((m) => onDisk.includes(m)), ...onDisk.filter((m) => !config.modules.includes(m))];
	return ordered.map((id) => {
		const dir = join(MODULES_DIR, id);
		const meta = readJson(join(dir, "module.json"));
		const seedPath = join(dir, "seed.json");
		// Traductions du contenu de démo : seed.en.json, seed.es.json…
		const traductions = Object.fromEntries(
			readdirSync(dir)
				.map((f) => f.match(/^seed\.([a-z]{2}(?:-[a-z]{2})?)\.json$/i))
				.filter(Boolean)
				.map((m) => [m[1], readJson(join(dir, m[0]))]),
		);
		return { id, dir, meta, seed: existsSync(seedPath) ? readJson(seedPath) : {}, traductions };
	});
}

// ─── build-seed ────────────────────────────────────────────────────
/**
 * Langues du site (module multilingue) ; sans le module : français seulement.
 * Module éteint : langue principale seulement (sinon les fiches traduites, créées dans la base,
 * s'afficheraient à la place des françaises : sans multilingue, EmDash ne trie pas par langue).
 */
function langues() {
	const f = join(ROOT, "src/modules/multilingue/langues.json");
	if (!existsSync(f)) return ["fr"];
	const { ordre } = readJson(f);
	return actif("multilingue") ? ordre : ordre.slice(0, 1);
}

/**
 * Contenu de démo traduit : chaque module peut fournir seed.<langue>.json (ex. seed.en.json) :
 *   {
 *     "content":    { "<collection>": { "<id de la fiche française>": { "slug": "…", "data": { champs traduits } } } },
 *     "menus":      { "<menu>": { "label": "…", "items": { "<url>": "Libellé traduit" } } },
 *     "taxonomies": { "<taxonomie>": { "label": "…", "labelSingular": "…", "terms": { "<slug>": "Libellé traduit" } } }
 *   }
 * Les champs non traduits (images, ordre, prix…) reprennent la valeur française.
 * Seules les langues de src/modules/multilingue/langues.json sont ajoutées.
 */
function ajouterTraductions(seed, modules, codes) {
	const [defaut, ...autres] = codes;
	if (!autres.length) return;
	// Identifiants des versions françaises (cibles de « translationOf »)
	for (const tax of seed.taxonomies) {
		tax.id ??= `tax:${tax.name}`;
		for (const term of tax.terms ?? []) term.id ??= `term:${tax.name}:${term.slug}`;
	}
	for (const menu of seed.menus.filter((m) => (m.locale ?? defaut) === defaut)) menu.id ??= `menu:${menu.name}`;

	// Dans l'admin, les champs communs le disent (les modifier dans une langue les change partout)
	for (const c of seed.collections)
		for (const f of c.fields ?? []) if (f.translatable === false && f.label && !f.label.includes("toutes les langues")) f.label += " · commun à toutes les langues";
	const communs = (col) => new Set((seed.collections.find((c) => c.slug === col)?.fields ?? []).filter((f) => f.translatable === false).map((f) => f.slug));
	for (const code of autres) {
		const libellesMenus = {};
		const taxos = {};
		for (const m of modules) {
			const tr = m.traductions?.[code];
			if (!tr) continue;
			for (const [col, fiches] of Object.entries(tr.content ?? {})) {
				const source = seed.content[col] ?? [];
				for (const [id, t] of Object.entries(fiches)) {
					const fr = source.find((e) => e.id === id && (e.locale ?? defaut) === defaut);
					if (!fr) continue;
					source.push({
						...structuredClone(fr),
						id: `${id}:${code}`,
						slug: t.slug ?? fr.slug,
						locale: code,
						translationOf: id,
						// Champs communs (translatable: false) : toujours la valeur française
						data: { ...structuredClone(fr.data), ...Object.fromEntries(Object.entries(t.data ?? {}).filter(([k]) => !communs(col).has(k))) },
					});
				}
			}
			for (const [nom, menu] of Object.entries(tr.menus ?? {})) {
				const cible = (libellesMenus[nom] ??= { items: {} });
				if (menu.label) cible.label = menu.label;
				Object.assign(cible.items, menu.items ?? {});
			}
			for (const [nom, tax] of Object.entries(tr.taxonomies ?? {})) {
				const cible = (taxos[nom] ??= { terms: {} });
				Object.assign(cible, { ...tax, terms: { ...cible.terms, ...(tax.terms ?? {}) } });
			}
		}
		// Menus : même structure que le menu français, libellés traduits (adresses localisées à l'affichage)
		for (const menu of seed.menus.filter((m) => (m.locale ?? defaut) === defaut)) {
			const t = libellesMenus[menu.name] ?? { items: {} };
			const traduire = (items) => items.map((it) => ({ ...it, label: t.items[it.url] ?? it.label, ...(it.children ? { children: traduire(it.children) } : {}) }));
			seed.menus.push({ ...structuredClone(menu), id: `${menu.id}:${code}`, label: t.label ?? menu.label, locale: code, translationOf: menu.id, items: traduire(menu.items ?? []) });
		}
		// Taxonomies : mêmes termes (même slug), libellés traduits
		for (const tax of seed.taxonomies.filter((x) => (x.locale ?? defaut) === defaut)) {
			const t = taxos[tax.name] ?? { terms: {} };
			seed.taxonomies.push({
				id: `${tax.id}:${code}`,
				name: tax.name,
				label: t.label ?? tax.label,
				labelSingular: t.labelSingular ?? tax.labelSingular,
				locale: code,
				translationOf: tax.id,
				terms: (tax.terms ?? []).map((term) => ({ ...term, id: `${term.id}:${code}`, label: t.terms[term.slug] ?? term.label, locale: code, translationOf: term.id })),
			});
		}
	}
}

function buildSeed() {
	const modules = loadModules();
	const config = loadConfig();
	const codes = langues();
	const gardee = (o) => !o.locale || codes.includes(o.locale);
	const seed = {
		$schema: "https://emdashcms.com/seed.schema.json",
		version: "1",
		// Langue des fiches sans « locale » (sinon EmDash les rangerait en anglais)
		defaultLocale: codes[0],
		meta: { name: config.client, description: `Site vitrine ${config.client} — template La Forge`, author: "La Forge" },
		settings: {},
		blockTypes: [],
		collections: [],
		taxonomies: [],
		menus: [],
		widgetAreas: [],
		sections: [],
		content: {},
	};

	for (const m of modules) {
		const s = m.seed;
		Object.assign(seed.settings, s.settings ?? {});
		for (const key of ["blockTypes", "collections", "taxonomies", "widgetAreas", "sections"]) {
			if (s[key]) seed[key].push(...s[key]);
		}
		// Menus fusionnés par nom : un module peut ajouter des liens à un menu existant
		for (const menu of (s.menus ?? []).filter(gardee)) {
			const existing = seed.menus.find((m) => m.name === menu.name && (m.locale ?? codes[0]) === (menu.locale ?? codes[0]));
			if (existing) existing.items.push(...(menu.items ?? []));
			else seed.menus.push(structuredClone(menu));
		}
		for (const [col, entries] of Object.entries(s.content ?? {})) {
			// Traductions (« locale ») seulement pour les langues du site
			(seed.content[col] ??= []).push(...entries.filter(gardee));
		}
	}

	ajouterTraductions(seed, modules, codes);

	for (const key of ["taxonomies", "widgetAreas", "sections"]) if (!seed[key].length) delete seed[key];

	// Copie des médias de démo : src/modules/<id>/media → seed/media/<id>
	rmSync(join(SEED_DIR, "media"), { recursive: true, force: true });
	mkdirSync(SEED_DIR, { recursive: true });
	for (const m of modules) {
		const media = join(m.dir, "media");
		if (existsSync(media)) cpSync(media, join(SEED_DIR, "media", m.id), { recursive: true });
	}

	// Fiches « Sections des pages » : une par composant placé avec section="…" dans src/pages
	if (seed.collections.some((c) => c.slug === "reglages_sections")) {
		const fiches = sectionsDesPages();
		const existantes = new Set((seed.content.reglages_sections ?? []).map((e) => e.slug));
		seed.content.reglages_sections = [...(seed.content.reglages_sections ?? []), ...fiches.filter((f) => !existantes.has(f.slug))];
	}

	for (const key of ["blockTypes"]) if (!seed[key].length) delete seed[key];
	writeJson(join(SEED_DIR, "seed.json"), seed);
	log(`seed/seed.json régénéré : ${modules.length} modules, ${seed.collections.length} collections`);
}

/**
 * Parcourt src/pages et repère les composants placés avec un attribut section="…".
 * Pour chacun, prépare une fiche « Sections des pages » pré-remplie avec le titre et
 * l'introduction écrits dans le code (la cliente pourra les modifier dans l'admin).
 */
function sectionsDesPages() {
	const pagesDir = join(ROOT, "src/pages");
	const walk = (dir) =>
		readdirSync(dir).flatMap((f) => {
			const p = join(dir, f);
			return statSync(p).isDirectory() ? walk(p) : p.endsWith(".astro") ? [p] : [];
		});
	// titre="…" ou titre={t("…")}
	const attr = (tag, name) => tag.match(new RegExp(`\\b${name}=(?:"([^"]*)"|\\{t\\("([^"]*)")`))?.slice(1).find((v) => v !== undefined) ?? "";
	const fiches = [];
	for (const file of walk(pagesDir)) {
		const src = readFileSync(file, "utf8");
		const rel = file.slice(pagesDir.length + 1).replace(/\.astro$/, "");
		const pageTitre = src.match(/<Layout[^>]*\btitle=(?:"([^"]+)"|\{t\("([^"]+)")/)?.slice(1).find(Boolean) ?? (rel === "index" ? "Accueil" : rel);
		for (const m of src.matchAll(/<([A-Z][A-Za-z]+)\b([^>]*?\bsection="([^"]+)"[^>]*)>/gs)) {
			const [, composant, tag, id] = m;
			const titre = attr(tag, "titre");
			const noms = { Texte: "Texte", TexteImage: "Texte + image", AppelAction: "Appel à l'action", Contact: "Formulaire de contact", Chiffres: "Chiffres clés", Services: "Services", DerniersArticles: "Derniers articles", Reseaux: "Réseaux sociaux" };
			const libelle = titre || `${noms[composant] ?? composant}${attr(tag, "texte") ? ` (${attr(tag, "texte")})` : ""}`;
			fiches.push({
				id: `section-${id}`,
				slug: id,
				status: "published",
				data: {
					title: `${pageTitre} — ${libelle}`,
					afficher: true,
					// Vides = les textes prévus dans le code (traduits dans chaque langue) ;
					// la cliente les remplace si elle veut, langue par langue
					surtitre: "",
					titre: "",
					intro: "",
					fond: "Couleur prévue par le design",
					couleur_fond: "#ffffff",
				},
			});
		}
	}
	return fiches;
}

/** Interrupteur d'un module (même règle que src/lib/modules.ts) : MODULE_<ID> du .env, sinon forge.config.json › actifs */
function actif(id) {
	let v = process.env[`MODULE_${id.toUpperCase()}`];
	if (v === undefined && existsSync(join(ROOT, ".env"))) {
		v = readFileSync(join(ROOT, ".env"), "utf8").match(new RegExp(`^\\s*MODULE_${id.toUpperCase()}\\s*=\\s*"?([^"#\\r\\n]*)`, "m"))?.[1]?.trim();
	}
	if (v) return !/^(false|0|non|no|off)$/i.test(v);
	return loadConfig().actifs?.[id] ?? true;
}

// ─── list ──────────────────────────────────────────────────────────
function list() {
	const modules = loadModules();
	console.log(`\nClient : ${loadConfig().client}`);
	console.log("● allumé  ○ éteint (forge.config.json › actifs, ou MODULE_<ID>=false dans .env)\n");
	for (const m of modules) {
		const comps = (m.meta.components ?? []).map((c) => c.replace(".astro", ""));
		const etat = m.meta.required ? " (obligatoire)" : actif(m.id) ? "" : " — ÉTEINT";
		console.log(`  ${m.meta.required ? "■" : actif(m.id) ? "●" : "○"} ${m.id.padEnd(13)} ${m.meta.label}${etat}`);
		console.log(`      ${m.meta.description}`);
		if (comps.length) console.log(`      composants : ${comps.map((c) => `<${c} />`).join(" ")}`);
		if (m.meta.pages?.length) console.log(`      pages : ${m.meta.pages.map((p) => `src/pages/${p}`).join(", ")}`);
	}
	console.log("");
}

// ─── remove ────────────────────────────────────────────────────────
function remove(ids) {
	if (!ids.length) fail("Indiquez au moins un module : pnpm forge remove galerie");
	const modules = loadModules();
	const byId = Object.fromEntries(modules.map((m) => [m.id, m]));
	for (const id of ids) {
		const m = byId[id];
		if (!m) fail(`Module inconnu : ${id}`);
		if (m.meta.required) fail(`Le module « ${id} » est obligatoire.`);
		const dependents = modules.filter((o) => !ids.includes(o.id) && (o.meta.dependsOn ?? []).includes(id)).map((o) => o.id);
		if (dependents.length) fail(`Le module « ${id} » est utilisé par : ${dependents.join(", ")}. Supprimez-les en même temps.`);
	}

	const removedComponents = [];
	for (const id of ids) {
		const m = byId[id];
		for (const file of m.meta.components ?? []) {
			const path = join(COMPONENTS_DIR, file);
			if (existsSync(path)) {
				rmSync(path, { recursive: true, force: true }); // fichier, ou dossier (ex. components/reservation)
				removedComponents.push(file);
				log(`composant src/components/${file} supprimé`);
			}
		}
		for (const page of m.meta.pages ?? []) {
			const path = join(ROOT, "src/pages", page);
			if (existsSync(path)) {
				rmSync(path, { recursive: true, force: true });
				log(`page(s) src/pages/${page} supprimée(s)`);
			}
		}
		rmSync(m.dir, { recursive: true, force: true });
		log(`module « ${id} » supprimé`);
	}
	cleanUsages(removedComponents);

	const config = loadConfig();
	config.modules = config.modules.filter((m) => !ids.includes(m));
	if (config.actifs) for (const id of ids) delete config.actifs[id];
	writeJson(CONFIG_PATH, config);
	buildSeed();
	console.log("\nLe schéma n'est appliqué qu'à la création de la base : lancez `pnpm forge init` pour repartir d'une base propre.");
}

/**
 * Retire des pages / layouts / composants les imports et les balises
 * des composants supprimés (ex. `import Galerie from "…/Galerie.astro"` et `<Galerie … />`).
 */
function cleanUsages(files) {
	if (!files.length) return;
	const walk = (dir) =>
		readdirSync(dir).flatMap((f) => {
			const p = join(dir, f);
			return statSync(p).isDirectory() ? walk(p) : p.endsWith(".astro") ? [p] : [];
		});
	for (const path of walk(SRC_DIR)) {
		let src = readFileSync(path, "utf8");
		const before = src;
		for (const file of files) {
			const importRe = new RegExp(`^import\\s+(\\w+)\\s+from\\s+["'][^"']*/${file.replace(".", "\\.")}["'];?\\s*\\n`, "m");
			const match = src.match(importRe);
			if (!match) continue;
			const name = match[1];
			src = src.replace(importRe, "");
			// balises auto-fermantes <Nom ... /> (sur une ou plusieurs lignes) et paires <Nom>…</Nom>
			src = src.replace(new RegExp(`^[ \\t]*<${name}\\b[^>]*?/>[ \\t]*\\n?`, "gms"), "");
			src = src.replace(new RegExp(`<${name}\\b[^>]*?/>`, "gs"), "");
			src = src.replace(new RegExp(`^[ \\t]*<${name}\\b[\\s\\S]*?</${name}>[ \\t]*\\n?`, "gm"), "");
		}
		if (src !== before) {
			writeFileSync(path, src);
			log(`nettoyé : ${path.slice(ROOT.length + 1)}`);
		}
	}
}

// ─── reset-db / init ───────────────────────────────────────────────
/**
 * Garde-fou : si `pnpm dev` tourne, il garde l'ancienne base ouverte et continue de l'utiliser
 * même après l'effacement (nouveaux champs invisibles, connexion impossible…). On refuse donc.
 */
function devEnCours() {
	const fichier = join(ROOT, ".astro", "dev.json");
	if (!existsSync(fichier)) return null;
	try {
		const { pid, url } = JSON.parse(readFileSync(fichier, "utf8"));
		process.kill(pid, 0); // lève une erreur si le processus n'existe plus
		return { pid, url };
	} catch {
		return null;
	}
}

function resetDb() {
	const dev = args.includes("--force") ? null : devEnCours();
	if (dev) {
		console.error(`\n✋ Le site tourne encore (pnpm dev, ${dev.url ?? "pid " + dev.pid}).`);
		console.error("   Arrêtez-le d'abord : Ctrl + C dans son terminal, ou `npx astro dev stop`,");
		console.error("   puis relancez cette commande. Rien n'a été effacé.\n");
		process.exit(1);
	}
	for (const p of ["data", "data.db", "data.db-wal", "data.db-shm", "uploads", ".emdash"]) rmSync(join(ROOT, p), { recursive: true, force: true });
	log("base locale et médias effacés");
}

function init() {
	resetDb();
	buildSeed();
	mkdirSync(join(ROOT, "data"), { recursive: true });
	execSync("npx emdash seed seed/seed.json --database ./data/data.db --uploads-dir ./data/uploads", { cwd: ROOT, stdio: "inherit" });
	log("base initialisée avec le contenu de démo. Lancez `pnpm dev`, puis `pnpm forge setup-forms`.");
}

// ─── setup-forms ───────────────────────────────────────────────────
async function setupForms(baseUrl = "http://localhost:4321") {
	const defs = loadModules().flatMap((m) => {
		const dir = join(m.dir, "forms");
		// contact.json = langue par défaut ; contact.en.json = version anglaise (seulement si le site est en anglais)
		const codes = langues();
		return existsSync(dir)
			? readdirSync(dir)
					.filter((f) => f.endsWith(".json") && codes.includes(f.match(/\.([a-z]{2}(?:-[a-z0-9]+)?)\.json$/i)?.[1] ?? codes[0]))
					.map((f) => readJson(join(dir, f)))
			: [];
	});
	if (!defs.length) return log("aucun formulaire à créer");

	// Session admin de développement (endpoint disponible uniquement avec `astro dev`)
	baseUrl = baseUrl.replace(/\/$/, "");
	const bypass = await fetch(`${baseUrl}/_emdash/api/setup/dev-bypass?content=0`, { redirect: "manual" }).catch(() => null);
	if (!bypass) fail(`Le site ne répond pas sur ${baseUrl} : lancez d'abord \`pnpm dev\` dans un autre terminal, puis relancez \`pnpm forge setup-forms\`.`);
	const cookie = (bypass.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
	if (!cookie) fail(`Impossible d'ouvrir une session de dev sur ${baseUrl} (le serveur \`pnpm dev\` tourne-t-il ?)`);
	const headers = { cookie, "content-type": "application/json", origin: baseUrl, "x-emdash-request": "1" };
	const api = (route, body) =>
		fetch(`${baseUrl}/_emdash/api/plugins/emdash-forms/${route}`, { method: "POST", headers, body: JSON.stringify(body ?? {}) }).then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json().catch(() => null) }));

	// Les demandes reçues partent par e-mail à l'adresse de l'entreprise (Informations de l'entreprise),
	// sauf si le formulaire en prévoit déjà une (le module emails envoie ensuite à l'e-mail actuel de l'entreprise).
	const infos = await fetch(`${baseUrl}/_emdash/api/content/infos`, { headers }).then((r) => r.json()).catch(() => null);
	const emailEntreprise = (infos?.data?.items ?? []).map((i) => i?.data?.email).find((e) => typeof e === "string" && e.includes("@"));

	const existing = await api("forms/list");
	if (!existing.ok) fail(`forms/list a échoué (${existing.status}) : ${JSON.stringify(existing.body)}`);
	const items = existing.body?.data?.items ?? existing.body?.items ?? [];
	const slugs = new Set(items.map((f) => f.slug ?? f.data?.slug));
	for (const def of defs) {
		if (slugs.has(def.slug)) {
			log(`formulaire « ${def.slug} » déjà présent`);
			continue;
		}
		if (emailEntreprise && def.settings && !def.settings.notifyEmails?.length) def.settings.notifyEmails = [emailEntreprise];
		const r = await api("forms/create", def);
		if (!r.ok) fail(`création du formulaire « ${def.slug} » : ${r.status} ${JSON.stringify(r.body)}`);
		log(`formulaire « ${def.slug} » créé${def.settings?.notifyEmails?.length ? ` (demandes envoyées à ${def.settings.notifyEmails.join(", ")})` : ""}`);
	}
}

// ─── CLI ───────────────────────────────────────────────────────────

// ─── langue ────────────────────────────────────────────────────────
/**
 * Ajoute une langue (module multilingue) :
 *  - langues.json : ordre, nom affiché, format des dates/prix, adresses (en français, à traduire) ;
 *  - textes/<code>.ts : toutes les phrases du site, en français, avec l'anglais en commentaire ;
 *  - forms/<form>.<code>.json : copie des formulaires français (slug « contact-es »), à traduire.
 * Rien n'est écrasé : un fichier déjà présent est gardé.
 */
function ajouterLangue([code]) {
	const dir = join(MODULES_DIR, "multilingue");
	if (!existsSync(dir)) return console.error("Module multilingue absent : rien à faire.");
	if (!/^[a-z]{2}$/.test(code ?? "")) return console.error("Usage : pnpm forge langue <code à 2 lettres>   (ex. pnpm forge langue es)");
	const fichier = join(dir, "langues.json");
	const config = readJson(fichier);
	const nomDe = (c) => {
		try {
			const n = new Intl.DisplayNames([c], { type: "language" }).of(c) ?? c;
			return n.charAt(0).toLocaleUpperCase(c) + n.slice(1);
		} catch {
			return c.toUpperCase();
		}
	};
	if (!config.ordre.includes(code)) config.ordre.push(code);
	config.langues[code] ??= { nom: nomDe(code), court: code.toUpperCase(), intl: `${code}-${code.toUpperCase()}` };
	// Adresses : on part des adresses françaises (/es/a-propos) — à remplacer par la traduction
	const francaises = Object.keys(Object.values(config.adresses ?? {})[0] ?? {});
	config.adresses ??= {};
	config.adresses[code] ??= Object.fromEntries(francaises.map((fr) => [fr, fr]));
	writeJson(fichier, config);
	log(`langues.json : « ${config.langues[code].nom} » ajoutée (${config.ordre.join(", ")})`);

	// Phrases du site : modèle anglais → toutes les clés, valeur française à traduire
	const cible = join(dir, "textes", `${code}.ts`);
	const modele = join(dir, "textes", "en.ts");
	if (existsSync(cible)) log(`textes/${code}.ts existe déjà : gardé`);
	else if (existsSync(modele)) {
		const lignes = [...readFileSync(modele, "utf8").matchAll(/^\t("(?:[^"\\]|\\.)*"): ("(?:[^"\\]|\\.)*"),$/gm)];
		const entete = [
			"/**",
			` * Textes fixes du site en ${config.langues[code].nom} : « phrase française » → traduction.`,
			" * À TRADUIRE : remplacer la partie droite de chaque ligne (l'anglais est en commentaire pour aider).",
			" * Ne pas toucher à la partie gauche. {nom} = valeur insérée par le code, à garder telle quelle.",
			" * Une ligne laissée en français s'affiche en français.",
			" */",
			"export default {",
		];
		const corps = lignes.map(([, fr, en]) => `\t${fr}: ${fr}, // ${JSON.parse(en)}`);
		writeFileSync(cible, [...entete, ...corps, "} satisfies Record<string, string>;", ""].join("\n"));
		log(`textes/${code}.ts créé : ${corps.length} phrases à traduire`);
	}

	// Formulaires : copie de la version française de chaque module
	for (const m of loadModules()) {
		const forms = join(m.dir, "forms");
		if (!existsSync(forms)) continue;
		for (const f of readdirSync(forms).filter((f) => /^[^.]+\.json$/.test(f))) {
			const dest = join(forms, f.replace(/\.json$/, `.${code}.json`));
			if (existsSync(dest)) continue;
			const form = readJson(join(forms, f));
			writeJson(dest, { ...form, name: `${form.name} (${config.langues[code].nom})`, slug: `${form.slug}-${code}` });
			log(`${m.id}/forms/${f.replace(/\.json$/, `.${code}.json`)} créé (textes en français, à traduire)`);
		}
	}

	console.log(`
À faire maintenant :
  1. src/modules/multilingue/langues.json → « adresses.${code} » : traduire les adresses (« a-propos »: « sobre-nosotros »…)
  2. src/modules/multilingue/textes/${code}.ts → traduire chaque ligne
  3. formulaires *.${code}.json des modules → traduire libellés, messages, e-mail de confirmation
  4. Facultatif : contenu de démo en seed.${code}.json (comme seed.en.json)
  5. Nouveau site : pnpm forge init, puis pnpm dev et pnpm forge setup-forms
     Site déjà en ligne : NE PAS lancer init (efface le contenu) → redémarrer le site, puis setup-forms`);
}

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
	case "list": list(); break;
	case "build-seed": buildSeed(); break;
	case "remove": remove(args); break;
	case "reset-db": resetDb(); break;
	case "init": init(); break;
	case "langue": ajouterLangue(args); break;
	case "setup-forms": await setupForms(args[0] ?? devEnCours()?.url ?? "http://localhost:4321"); break;
	default:
		console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(2, 12).map((l) => l.replace(/^ \* ?/, "")).join("\n"));
}

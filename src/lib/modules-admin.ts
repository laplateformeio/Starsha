/**
 * Admin : masque les rubriques des modules éteints, et réaffiche celles des modules rallumés.
 * Coupe aussi le plugin Forms quand ni le contact ni le devis ne sont allumés.
 *
 * Lancé une fois au démarrage du site (première requête, depuis src/middleware.ts).
 * Les rubriques restent dans la base avec leurs fiches : rien n'est supprimé.
 *
 * ⚠ Utilise le « runtime » interne d'EmDash (comme src/lib/emdash-serveur.ts) :
 * à revérifier après une mise à jour d'EmDash.
 */
import { moduleActif, rubriquesDesModules } from "./modules";

let enCours: Promise<void> | null = null;

export function synchroniserAdmin(): Promise<void> {
	enCours ??= synchroniser().catch((erreur) => {
		console.warn("[forge] Synchronisation des modules dans l'admin impossible :", erreur);
		enCours = null; // nouvel essai à la prochaine requête
	});
	return enCours;
}

async function synchroniser() {
	const runtime = (globalThis as Record<symbol, any>)[Symbol.for("emdash:runtime-holder")]?.instance;
	if (!runtime?.schemaRegistry) throw new Error("EmDash pas encore prêt");
	const registre = runtime.schemaRegistry;

	for (const [id, rubriques] of await rubriquesDesModules()) {
		const masquer = !moduleActif(id);
		for (const slug of rubriques) {
			const rubrique = await registre.getCollection(slug);
			if (rubrique && Boolean(rubrique.hidden) !== masquer) await registre.updateCollection(slug, { hidden: masquer });
		}
	}

	// Plugin Forms (formulaires de contact et de devis)
	const formsVoulu = moduleActif("contact") || moduleActif("devis");
	const present = runtime.allPipelinePlugins?.some?.((p: { id: string }) => p.id === "emdash-forms");
	if (present && typeof runtime.isPluginEnabled === "function" && runtime.isPluginEnabled("emdash-forms") !== formsVoulu) {
		await runtime.setPluginStatus("emdash-forms", formsVoulu ? "active" : "inactive");
	}
}

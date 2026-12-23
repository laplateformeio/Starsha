/**
 * Module réservation — menu de l'admin selon le mode choisi.
 *
 * La fiche « Réglages des réservations » est toujours masquée : les réglages se font dans la page
 * « Gestion des réservations » du plugin, qui n'affiche que les champs du mode choisi.
 * En mode Cal.com, tout se gère chez Cal.com : les rubriques « Prestations réservables » et
 * « Réservations » sont aussi masquées (leurs fiches restent dans la base) ; elles réapparaissent
 * si on revient à un autre mode.
 *
 * Appelé au démarrage (src/lib/modules-admin.ts, qui lance le `synchroniser` de chaque module
 * qui a un admin.ts) et à chaque enregistrement des réglages (plugin.ts).
 *
 * ⚠ Utilise le « runtime » interne d'EmDash (comme src/lib/modules-admin.ts) :
 * à revérifier après une mise à jour d'EmDash.
 */
export const RUBRIQUES_HORS_CALCOM = ["prestations_resa", "reservations"];
/** Toujours masquée : remplacée par l'onglet Réglages de la page « Gestion des réservations » */
export const RUBRIQUE_REGLAGES = "reglages_resa";

const runtime = () => (globalThis as Record<symbol, any>)[Symbol.for("emdash:runtime-holder")]?.instance;

/** Masque ou réaffiche les rubriques selon le mode (« Agenda du site », « Demande », « Cal.com ») */
export async function appliquerMode(mode: unknown) {
	const registre = runtime()?.schemaRegistry;
	if (!registre) throw new Error("EmDash pas encore prêt");
	const masquees: [string, boolean][] = [
		...RUBRIQUES_HORS_CALCOM.map((slug): [string, boolean] => [slug, mode === "Cal.com"]),
		[RUBRIQUE_REGLAGES, true],
	];
	for (const [slug, masquer] of masquees) {
		const rubrique = await registre.getCollection(slug);
		if (rubrique && Boolean(rubrique.hidden) !== masquer) await registre.updateCollection(slug, { hidden: masquer });
	}
}

/** Mode enregistré dans « Réglages des réservations » */
export async function modeEnregistre(): Promise<string> {
	const r = runtime();
	if (typeof r?.handleContentList !== "function") return "";
	const res = await r.handleContentList("reglages_resa", { limit: 1 });
	const fiche = res?.data?.items?.[0];
	return String(fiche?.data?.mode ?? "");
}

/** Au démarrage du site (module allumé seulement) */
export async function synchroniser() {
	await appliquerMode(await modeEnregistre());
}

/**
 * Module réservation — menu de l'admin selon le mode choisi.
 *
 * En mode Cal.com, tout se gère chez Cal.com : les rubriques « Prestations réservables » et
 * « Réservations » sont masquées (leurs fiches restent dans la base) ; la page « Réservations »
 * du plugin donne les boutons vers Cal.com. Elles réapparaissent si on revient à un autre mode.
 *
 * Appelé au démarrage (src/lib/modules-admin.ts, qui lance le `synchroniser` de chaque module
 * qui a un admin.ts) et à chaque enregistrement des réglages (plugin.ts).
 *
 * ⚠ Utilise le « runtime » interne d'EmDash (comme src/lib/modules-admin.ts) :
 * à revérifier après une mise à jour d'EmDash.
 */
export const RUBRIQUES_HORS_CALCOM = ["prestations_resa", "reservations"];

const runtime = () => (globalThis as Record<symbol, any>)[Symbol.for("emdash:runtime-holder")]?.instance;

/** Masque ou réaffiche les rubriques selon le mode (« Agenda du site », « Demande », « Cal.com ») */
export async function appliquerMode(mode: unknown) {
	const registre = runtime()?.schemaRegistry;
	if (!registre) throw new Error("EmDash pas encore prêt");
	const masquer = mode === "Cal.com";
	for (const slug of RUBRIQUES_HORS_CALCOM) {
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

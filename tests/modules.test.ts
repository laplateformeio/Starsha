import { afterEach, describe, expect, it } from "vitest";
import forge from "../forge.config.json";
import { cheminActif, moduleActif, moduleDeChemin, rubriquesDesModules } from "../src/lib/modules";

afterEach(() => {
	delete process.env.MODULE_BLOG;
	delete process.env.MODULE_CORE;
});

describe("interrupteurs des modules", () => {
	it("suit forge.config.json (allumé sans réglage), le .env est prioritaire", () => {
		// Valeur lue dans le projet : le test passe aussi chez un client qui a éteint le blog
		const actifs: Record<string, boolean> = forge.actifs;
		expect(moduleActif("blog")).toBe(actifs.blog ?? true);
		process.env.MODULE_BLOG = "false";
		expect(moduleActif("blog")).toBe(false);
		process.env.MODULE_BLOG = "true";
		expect(moduleActif("blog")).toBe(true);
	});
	it("les modules obligatoires restent allumés", () => {
		process.env.MODULE_CORE = "false";
		expect(moduleActif("core")).toBe(true);
	});
	it("un module absent du projet est éteint", () => {
		expect(moduleActif("inexistant")).toBe(false);
	});
	it("les pages et liens d'un module éteint sont repérés", () => {
		expect(moduleDeChemin("/blog/mon-article")).toBe("blog");
		expect(moduleDeChemin("/devis")).toBe("devis");
		expect(moduleDeChemin("/contact")).toBe(null);
		process.env.MODULE_BLOG = "false";
		expect(cheminActif("/blog")).toBe(false);
		expect(cheminActif("/blog?suite=2")).toBe(false);
		expect(cheminActif("/services")).toBe(true);
		expect(cheminActif("https://exemple.fr/blog")).toBe(true);
	});
	it("connaît les rubriques de l'admin de chaque module", async () => {
		const rubriques = await rubriquesDesModules();
		expect(rubriques.get("blog")).toContain("articles");
		expect(rubriques.has("core")).toBe(false);
	});
});

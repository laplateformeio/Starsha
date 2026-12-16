import { describe, expect, it } from "vitest";
import { dureeTexte, nombreTexte, prixTexte } from "../src/lib/format";

// Hors requête, la langue est la langue par défaut (français)
const nbsp = (s: string) => s.replace(/[  ]/g, " ");

describe("prix et durées en français", () => {
	it("prix", () => {
		expect(nbsp(prixTexte("À partir de", 1500))).toBe("À partir de 1 500 €");
		expect(nbsp(prixTexte("Prix fixe", 49.9))).toBe("49,90 €");
		expect(prixTexte("Gratuit", null)).toBe("Gratuit");
		expect(prixTexte("Pas de prix affiché", 100)).toBe("");
	});
	it("durées", () => {
		expect(dureeTexte(4, 6, "semaines")).toBe("4 à 6 semaines");
		expect(dureeTexte(1.5, null, "heures")).toBe("1 h 30");
		expect(dureeTexte(45, null, "minutes")).toBe("45 min");
		expect(dureeTexte(null, null, "jours")).toBe("");
	});
	it("nombres", () => {
		expect(nombreTexte("4,9")).toBe("4,9");
		expect(nombreTexte("400")).toBe("400");
	});
});

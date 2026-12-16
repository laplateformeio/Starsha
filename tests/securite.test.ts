import { describe, expect, it } from "vitest";
import { celluleCsv, cheminSur, limiteAtteinte } from "../src/lib/securite";

describe("cheminSur : retour limité aux pages du site", () => {
	it("garde un chemin du site avec son ancre", () => {
		expect(cheminSur("/services#newsletter")).toBe("/services#newsletter");
	});
	it.each(["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "", null])("refuse %s", (brut) => {
		expect(cheminSur(brut)).toBe("/");
	});
});

describe("celluleCsv : pas de formule exécutable dans Excel", () => {
	it("désactive une formule", () => {
		expect(celluleCsv('=HYPERLINK("http://x","clic")')).toBe(`"'=HYPERLINK(""http://x"",""clic"")"`);
		expect(celluleCsv("@SUM(A1)")).toBe(`"'@SUM(A1)"`);
	});
	it("laisse un téléphone et un nom tels quels", () => {
		expect(celluleCsv("+33 6 12 34 56 78")).toBe(`"+33 6 12 34 56 78"`);
		expect(celluleCsv("Marie Dupont")).toBe(`"Marie Dupont"`);
	});
});

describe("limiteAtteinte : 8 envois par adresse IP et par formulaire en 10 minutes", () => {
	it("bloque le 9e envoi, compte chaque événement comme un seul formulaire, libère après 10 minutes", () => {
		const t0 = 1_000_000;
		for (let i = 0; i < 8; i++) expect(limiteAtteinte("1.2.3.4", `/agenda/evenement-${i}/inscription`, t0 + i)).toBe(false);
		expect(limiteAtteinte("1.2.3.4", "/agenda/autre/inscription", t0 + 10)).toBe(true);
		expect(limiteAtteinte("5.6.7.8", "/agenda/autre/inscription", t0 + 10)).toBe(false);
		expect(limiteAtteinte("1.2.3.4", "/agenda/autre/inscription", t0 + 11 * 60 * 1000)).toBe(false);
	});
});

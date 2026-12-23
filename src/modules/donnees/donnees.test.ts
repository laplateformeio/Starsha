import { describe, expect, it } from "vitest";
import { DUREES, dateLimite, dureeTexte, fournisseurSmtp, lireDurees } from "./registre";

describe("module données personnelles", () => {
	it("calcule la date limite de conservation", () => {
		const maintenant = new Date("2026-12-23T10:00:00Z");
		expect(dateLimite(maintenant, 36, "mois")).toBe("2023-12-23");
		expect(dateLimite(maintenant, 120, "mois")).toBe("2016-12-23");
		expect(dateLimite(maintenant, 30, "jours")).toBe("2026-11-23");
		expect(dateLimite(maintenant, 0, "jours")).toBe("2026-12-23");
	});
	it("lit les durées réglées, avec les valeurs CNIL par défaut", () => {
		expect(lireDurees(null)).toEqual(DUREES);
		expect(lireDurees({ duree_reservations: 12, duree_inscriptions: "", duree_desinscrits: 7 })).toEqual({ ...DUREES, reservations: 12, desinscrits: 7 });
		// Paiements : jamais moins de 10 ans (obligation comptable)
		expect(lireDurees({ duree_paiements: 24 }).paiements).toBe(120);
		expect(lireDurees({ duree_reservations: -3 }).reservations).toBe(36);
	});
	it("écrit les durées", () => {
		expect(dureeTexte(36)).toBe("3 ans");
		expect(dureeTexte(12)).toBe("1 an");
		expect(dureeTexte(18)).toBe("18 mois");
	});
	it("reconnaît le fournisseur d'e-mails et les transferts hors UE", () => {
		expect(fournisseurSmtp("smtp.resend.com")).toEqual({ nom: "Resend (Resend, Inc., États-Unis)", horsUE: true });
		expect(fournisseurSmtp("smtp-relay.brevo.com")?.horsUE).toBe(false);
		expect(fournisseurSmtp("ssl0.ovh.net")?.nom).toBe("OVHcloud (France)");
		expect(fournisseurSmtp("")).toBeNull();
		expect(fournisseurSmtp("mail.exemple.fr")).toEqual({ nom: "mail.exemple.fr", horsUE: false });
	});
});

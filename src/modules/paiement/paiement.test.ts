import { describe, expect, it } from "vitest";
import { aEnvoyer, adresseLivraison, centimes, colisPaye, lireStock, natureDe, venteDe } from "./logique";

describe("module paiement", () => {
	it("convertit les prix en centimes", () => {
		expect(centimes(39.9)).toBe(3990);
		expect(centimes("39,90")).toBe(3990);
		expect(centimes("")).toBe(0);
		expect(centimes(-5)).toBe(0);
	});
	it("lit le type de vente et ce que reçoit l'acheteur", () => {
		expect(venteDe("Abonnement mensuel")).toBe("mensuel");
		expect(venteDe("Abonnement annuel")).toBe("annuel");
		expect(venteDe(undefined)).toBe("unique");
		expect(natureDe("Objet à livrer")).toBe("livraison");
		expect(natureDe("Fichier à télécharger")).toBe("fichier");
		expect(natureDe("Service ou bon cadeau")).toBe("service");
	});
	it("lit le stock (vide = illimité)", () => {
		expect(lireStock(null)).toBeNull();
		expect(lireStock("")).toBeNull();
		expect(lireStock(0)).toBe(0);
		expect(lireStock(3.7)).toBe(3);
		expect(lireStock(-2)).toBe(0);
	});
	it("met en forme l'adresse de livraison Stripe (nouvelle et ancienne API)", () => {
		const adresse = { line1: "3 rue des Lilas", line2: "", postal_code: "13001", city: "Marseille", state: null, country: "FR" };
		expect(adresseLivraison({ collected_information: { shipping_details: { name: "Léa Martin", address: adresse } } })).toBe("Léa Martin\n3 rue des Lilas\n13001 Marseille\nFR");
		expect(adresseLivraison({ shipping_details: { name: "Léa", address: adresse } })).toContain("13001 Marseille");
		expect(adresseLivraison({})).toBe("");
	});
	it("liste les colis à envoyer : achats et box d'abonnement payés", () => {
		const adresse = "Léa Martin\n3 rue des Lilas\n75011 Paris";
		expect(aEnvoyer({ type: "Achat", statut: "Payé", adresse_livraison: adresse })).toBe(true);
		expect(aEnvoyer({ type: "Achat", statut: "Payé", adresse_livraison: adresse, envoye: 1 })).toBe(false);
		expect(aEnvoyer({ type: "Achat", statut: "Remboursé", adresse_livraison: adresse })).toBe(false);
		expect(aEnvoyer({ type: "Achat", statut: "Payé", adresse_livraison: "" })).toBe(false);
		// box : première échéance et renouvellements
		expect(aEnvoyer({ type: "Abonnement", statut: "Abonnement actif", adresse_livraison: adresse })).toBe(true);
		expect(aEnvoyer({ type: "Abonnement", statut: "Payé (renouvellement)", adresse_livraison: adresse })).toBe(true);
		expect(colisPaye({ type: "Abonnement", statut: "Abonnement résilié", adresse_livraison: adresse })).toBe(true);
		// abonnement à un service (sans livraison)
		expect(aEnvoyer({ type: "Abonnement", statut: "Abonnement actif", adresse_livraison: "" })).toBe(false);
	});
});

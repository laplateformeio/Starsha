import { describe, expect, it } from "vitest";
import { marqueEmail } from "../../lib/emails-marques";
import { completerTexte, franciserFormulaire, versHtml, type Identite } from "./mise-en-forme";

const id: Identite = { nom: "Atelier Démo", couleur: "#b4471f", couleurTexte: "#ffffff", telephone: "04 91 00 00 00", email: "contact@atelier.fr", site: "https://atelier.fr" };
const texte = ["Bonjour Léa,", "", "Votre réservation est confirmée.", marqueEmail("reservation-confirmee", "en"), "", "Massage — 24/12 à 9h30", "Lieu : Marseille", "", "Ajouter à mon agenda : https://atelier.fr/a.ics", "", "Atelier Démo"].join("\n");
const reglages = (langue: string) => (langue === "en" ? { signature: "See you soon,\nStarsha", intros: { "reservation-confirmee": "We can't wait to see you!" } } : {});

describe("module emails", () => {
	it("remplace le repère par le petit mot de la bonne langue, et la signature", () => {
		const r = completerTexte(texte, reglages, "Atelier Démo");
		expect(r.langue).toBe("en");
		expect(r.texte).toContain("Votre réservation est confirmée.\n\nWe can't wait to see you!");
		expect(r.texte.endsWith("See you soon,\nStarsha")).toBe(true);
		expect(r.texte).not.toContain("⟦");
	});
	it("retire le repère sans petit mot, garde le nom de l'entreprise", () => {
		const r = completerTexte(texte, () => ({}), "Atelier Démo");
		expect(r.texte).not.toContain("⟦");
		expect(r.texte).not.toMatch(/\n{3,}/);
		expect(r.texte.endsWith("Atelier Démo")).toBe(true);
	});
	it("remplace « À bientôt, » + nom par la signature", () => {
		const t = ["Bonjour,", "", "Inscrit.", marqueEmail("inscription-agenda", "fr"), "", "À bientôt,", "Atelier Démo"].join("\n");
		expect(completerTexte(t, () => ({ signature: "À très vite !" }), "Atelier Démo").texte.endsWith("Inscrit.\n\nÀ très vite !")).toBe(true);
	});
	it("laisse les e-mails sans repère tels quels", () => {
		expect(completerTexte("Nouvelle vente.\n\nAtelier Démo", () => ({ signature: "x" }), "Atelier Démo")).toEqual({ texte: "Nouvelle vente.\n\nAtelier Démo", langue: null });
	});
	it("met en page : bouton, encadré, échappement, pied de page", () => {
		const html = versHtml(completerTexte(texte, () => ({}), "Atelier Démo").texte + "\n\n<script>", "Sujet", id, "en");
		expect(html).toContain('<html lang="en">');
		expect(html).toMatch(/<a href="https:\/\/atelier\.fr\/a\.ics" style="display:inline-block;background:#b4471f[^"]*">Ajouter à mon agenda<\/a>/);
		expect(html).toContain("border-left:4px solid #b4471f");
		expect(html).toContain("&lt;script&gt;");
		expect(html).not.toContain("<script>");
		expect(html).toContain("04 91 00 00 00");
		expect(html).toContain(">atelier.fr<");
	});
	it("met les e-mails des formulaires en français", () => {
		const r = franciserFormulaire({ subject: "New submission: Contact", text: 'New submission for "Contact"\n\nNom: Paul\nRGPD: true\n\nSubmitted at: 2026-12-23T14:12:43.372Z', replyTo: "paul@example.com" });
		expect(r.subject).toBe("Nouvelle demande : Contact");
		expect(r.text).toContain("Nouvelle demande envoyée avec le formulaire « Contact ».");
		expect(r.text).toContain("Nom : Paul\nRGPD : oui");
		expect(r.text).toContain("Reçue le 23 décembre 2026 à 15h12");
		expect(r.text).toContain("il partira à paul@example.com");
	});
});

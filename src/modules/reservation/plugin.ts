/**
 * Plugin « Réservations » (module reservation).
 *
 * Quand le client change le statut d'une réservation dans l'admin
 * (« En attente » → « Confirmée » ou « Annulée »), le visiteur reçoit un e-mail.
 * Les e-mails partent par l'envoi d'e-mails du site (admin › Paramètres › E-mail, ou EMAIL_SMTP_*).
 *
 * Droit « content:write » : EmDash l'exige pour lire la fiche avant son enregistrement
 * (content:beforeSave) ; le plugin ne modifie rien.
 *
 * Les réservations créées par le formulaire du site ne passent pas ici pour l'e-mail :
 * le formulaire envoie lui-même ses e-mails (src/modules/reservation/data.ts).
 */
import { definePlugin } from "emdash";

type Donnees = Record<string, unknown>;
const texte = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Statut avant l'enregistrement en cours, par réservation (rempli avant, lu après l'enregistrement) */
const avant = new Map<string, string>();

function dateLongue(date: string) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
	return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
		new Date(`${date}T00:00:00Z`),
	);
}

export function createPlugin() {
	return definePlugin({
		id: "forge-reservation",
		version: "1.0.0",
		displayName: "Réservations",
		capabilities: ["email:send", "content:write"],
		hooks: {
			"content:beforeSave": async (event, ctx) => {
				if (event.collection !== "reservations" || event.isNew || !event.id) return;
				const actuelle = await ctx.content?.get("reservations", event.id);
				if (actuelle) avant.set(event.id, texte(actuelle.data?.statut));
			},
			"content:afterSave": async (event, ctx) => {
				if (event.collection !== "reservations" || event.isNew) return;
				const r = event.content as Donnees & { id?: string; data?: Donnees };
				const id = String(r.id ?? "");
				const d: Donnees = r.data ?? r;
				const ancien = avant.get(id);
				avant.delete(id);
				const statut = texte(d.statut);
				if (ancien === undefined || ancien === statut || (statut !== "Confirmée" && statut !== "Annulée")) return;
				const email = texte(d.email);
				if (!email || !ctx.email) {
					ctx.log.warn("Réservation : e-mail au client non envoyé (pas d'adresse ou envoi d'e-mails non configuré)");
					return;
				}

				// Nom et coordonnées de l'entreprise (admin › Informations de l'entreprise)
				let entreprise: Donnees = {};
				try {
					const infos = await ctx.content?.list("infos", { limit: 1 });
					entreprise = (infos?.items?.[0]?.data as Donnees) ?? {};
				} catch {
					// pas grave : on signe avec le nom du site
				}
				const nomSite = texte(entreprise.nom_commercial) || ctx.site?.name || "";
				const telephone = texte(entreprise.telephone);
				const quand = `${dateLongue(texte(d.date))} à ${texte(d.heure).replace(":", "h")}`;
				const prestation = texte(d.prestation_nom);
				const lieu = texte(d.lieu);
				const confirmee = statut === "Confirmée";

				try {
					await ctx.email.send({
						to: email,
						replyTo: texte(entreprise.email) || undefined,
						subject: `${confirmee ? "Réservation confirmée" : "Réservation annulée"} : ${prestation}`,
						text: [
							`Bonjour ${texte(d.nom)},`,
							"",
							confirmee ? "Bonne nouvelle : votre réservation est confirmée." : "Votre réservation a été annulée.",
							"",
							`${prestation} — ${quand}`,
							...(confirmee && lieu ? [`Lieu : ${lieu}${texte(d.adresse) ? ` : ${texte(d.adresse)}` : ""}`] : []),
							"",
							confirmee
								? `Un empêchement ? Répondez simplement à cet e-mail${telephone ? ` ou appelez-nous au ${telephone}` : ""}.`
								: `Pour toute question, ou pour choisir un autre créneau, répondez à cet e-mail${telephone ? ` ou appelez-nous au ${telephone}` : ""}.`,
							"",
							nomSite,
						].join("\n"),
					} as any);
				} catch (err) {
					ctx.log.error("Réservation : e-mail au client non envoyé", { erreur: String((err as Error)?.message ?? err) });
				}
			},
		},
	});
}

export default createPlugin;

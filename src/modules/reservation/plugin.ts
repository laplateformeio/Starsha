/**
 * Plugin « Réservations » (module reservation).
 *
 *  - Page « Réservations » de l'admin et encadré du tableau de bord, selon le mode :
 *    Agenda du site / Demande → réservations en attente et à venir, lien vers la liste ;
 *    Cal.com → boutons vers Cal.com (réservations, horaires, prestations), où tout se gère.
 *  - Mode changé dans les réglages → menu de l'admin mis à jour (admin.ts : en mode Cal.com,
 *    « Prestations réservables » et « Réservations » sont masquées).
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
import { appliquerMode } from "./admin";
import { lienCalcom } from "./saisie";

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

type Ctx = { content?: { list: (c: string, o?: Record<string, unknown>) => Promise<{ items: { id: string; data: Donnees }[] }> }; request?: Request };

/** Lien vers une page de l'admin : l'admin n'accepte que des adresses complètes pour une liste */
const admin = (ctx: Ctx, chemin: string) => new URL(chemin, ctx.request?.url ?? "http://localhost").href;

/** Contenu de la page « Réservations » et de l'encadré du tableau de bord */
async function ecran(ctx: Ctx, encadre: boolean) {
	const fiche = (await ctx.content?.list("reglages_resa", { limit: 1 }))?.items?.[0];
	const reglages: Donnees = fiche?.data ?? {};
	const mode = texte(reglages.mode) || "Agenda du site";
	const titre = encadre ? [] : [{ type: "header", text: "Réservations" }];
	const reglagesLien = {
		type: "link",
		label: "Réglages des réservations",
		target: fiche ? { kind: "content", collection: "reglages_resa", id: fiche.id } : { kind: "external", url: admin(ctx, "/_emdash/admin/content/reglages_resa") },
		appearance: "secondary",
	};

	if (mode === "Cal.com") {
		const cal = lienCalcom(reglages.calcom_lien);
		if (!cal) {
			return [
				...titre,
				{ type: "banner", variant: "alert", title: "Lien Cal.com manquant", description: "Le mode Cal.com est choisi, mais aucun lien valide n'est enregistré : le formulaire de réservation n'apparaît pas sur le site. Collez le lien de votre page Cal.com dans les réglages (ex. https://cal.com/votre-nom/30min)." },
				{ type: "actions", elements: [{ ...reglagesLien, appearance: "primary" }] },
			];
		}
		const vers = (chemin: string) => ({ kind: "external", url: `${cal.origin}${chemin}` });
		return [
			...titre,
			{
				type: "section",
				text: encadre
					? "Vos rendez-vous se gèrent sur Cal.com."
					: "Votre site affiche votre agenda Cal.com : vos rendez-vous, vos horaires et vos prestations se gèrent sur Cal.com (connectez-vous avec votre compte Cal.com). Un rendez-vous ajouté dans votre agenda Google ou Outlook relié à Cal.com bloque automatiquement le créneau.",
			},
			{
				type: "actions",
				elements: [
					{ type: "link", label: "Mes rendez-vous sur Cal.com", target: vers("/bookings/upcoming"), appearance: "primary" },
					...(encadre
						? []
						: [
								{ type: "link", label: "Mes horaires", target: vers("/availability"), appearance: "secondary" },
								{ type: "link", label: "Mes prestations", target: vers("/event-types"), appearance: "secondary" },
							]),
				],
			},
			...(encadre ? [] : [{ type: "context", text: "Pour revenir aux réservations gérées dans le site, changez le mode dans les réglages." }, { type: "actions", elements: [reglagesLien] }]),
		];
	}

	// Agenda du site ou Demande : réservations rangées dans le site
	const liste = (await ctx.content?.list("reservations", { limit: 500 }))?.items ?? [];
	const aujourdhui = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
	const aVenir = liste.filter((r) => texte(r.data?.date) >= aujourdhui);
	const enAttente = aVenir.filter((r) => texte(r.data?.statut) === "En attente").length;
	const confirmees = aVenir.filter((r) => texte(r.data?.statut) === "Confirmée").length;
	return [
		...titre,
		{
			type: "stats",
			items: [
				{ label: "À confirmer", value: String(enAttente) },
				{ label: "Confirmées à venir", value: String(confirmees) },
			],
		},
		...(encadre
			? []
			: [
					{
						type: "section",
						text:
							mode === "Demande"
								? "Mode Demande : les visiteurs proposent un créneau, sans contrôle des places. Vérifiez votre agenda, puis passez chaque demande à « Confirmée » ou « Annulée » : le visiteur reçoit un e-mail."
								: "Ouvrez une réservation et passez son statut à « Confirmée » ou « Annulée » : le visiteur reçoit un e-mail. Une réservation annulée libère sa place.",
					},
				]),
		{
			type: "actions",
			elements: [
				{ type: "link", label: "Voir les réservations", target: { kind: "external", url: admin(ctx, "/_emdash/admin/content/reservations") }, appearance: "primary" },
				...(encadre ? [] : [reglagesLien]),
			],
		},
	];
}

export function createPlugin() {
	return definePlugin({
		id: "forge-reservation",
		version: "1.0.0",
		displayName: "Réservations",
		capabilities: ["email:send", "content:write"],
		admin: {
			pages: [{ path: "/", label: "Réservations", icon: "calendar-check" }],
			widgets: [{ id: "reservations", size: "third", title: "Réservations" }],
		},
		routes: {
			admin: {
				// Les Éditeurs (rôle du client) y ont accès, pas seulement les Administrateurs
				permission: "plugins:read",
				handler: async (ctx) => {
					try {
						return { blocks: await ecran(ctx as unknown as Ctx, ctx.ui?.surface === "dashboard-widget") };
					} catch (err) {
						ctx.log.error("Réservations : écran non affiché", { erreur: String((err as Error)?.message ?? err) });
						return { blocks: [{ type: "banner", variant: "alert", title: "Réservations indisponibles", description: "Rechargez la page. Si le problème continue, demandez une maintenance." }] };
					}
				},
			},
		},
		hooks: {
			"content:beforeSave": async (event, ctx) => {
				if (event.collection !== "reservations" || event.isNew || !event.id) return;
				const actuelle = await ctx.content?.get("reservations", event.id);
				if (actuelle) avant.set(event.id, texte(actuelle.data?.statut));
			},
			"content:afterSave": async (event, ctx) => {
				// Mode changé : menu de l'admin mis à jour (visible au prochain chargement de page)
				if (event.collection === "reglages_resa") {
					const c = event.content as Donnees & { data?: Donnees };
					try {
						await appliquerMode((c.data ?? c).mode);
					} catch (err) {
						ctx.log.warn("Réservations : menu de l'admin non mis à jour", { erreur: String((err as Error)?.message ?? err) });
					}
					return;
				}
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

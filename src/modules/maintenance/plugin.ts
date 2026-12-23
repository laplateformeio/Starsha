/**
 * Plugin « Demander une maintenance » (module maintenance, obligatoire).
 *
 *  - Admin › « Demander une maintenance » : formulaire (type, urgence, page, description, téléphone).
 *    Capture d'écran : le client répond à l'e-mail de copie en la joignant (pas d'envoi de fichier dans ce formulaire).
 *  - Tableau de bord de l'admin : encadré « Besoin d'aide ? » avec un bouton vers ce formulaire.
 *  - À l'envoi : e-mail à La Forge (réponse directe au client) + copie au client.
 *
 * Adresse de La Forge : FORGE_EMAIL_MAINTENANCE dans le .env du site, et nulle part ailleurs.
 * Le dépôt du template est public : une adresse écrite dans le code recevrait les demandes de
 * maintenance de tous ceux qui réutilisent le template.
 * Les e-mails partent par l'envoi d'e-mails du site (admin › Paramètres › E-mail, ou EMAIL_SMTP_*).
 * Les écrans sont décrits en « Block Kit » (blocs JSON affichés par l'admin EmDash).
 */
import { definePlugin } from "emdash";

type Options = Record<string, never>;
type Valeurs = Record<string, unknown>;

const TYPES = [
	{ label: "Un bug ou un problème sur le site", value: "Bug ou problème" },
	{ label: "Une modification (contenu, mise en page)", value: "Modification" },
	{ label: "Une nouvelle fonctionnalité", value: "Nouvelle fonctionnalité" },
	{ label: "Une question", value: "Question" },
];
const URGENCES = [
	{ label: "Pas pressé", value: "Pas pressé" },
	{ label: "Dans la semaine", value: "Dans la semaine" },
	{ label: "Urgent : le site ne fonctionne plus", value: "Urgent" },
];

const texte = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function formulaire(valeurs: Valeurs = {}) {
	return {
		type: "form",
		block_id: "demande",
		fields: [
			{ type: "select", action_id: "type", label: "Votre demande concerne", options: TYPES, initial_value: texte(valeurs.type) || TYPES[0].value },
			{ type: "radio", action_id: "urgence", label: "Urgence", options: URGENCES, initial_value: texte(valeurs.urgence) || URGENCES[0].value },
			{ type: "text_input", action_id: "page", label: "Page concernée (facultatif)", placeholder: "ex. la page Services, ou son adresse", initial_value: texte(valeurs.page) },
			{
				type: "text_input",
				action_id: "description",
				label: "Description",
				placeholder: "Que se passe-t-il ? Que souhaitez-vous ? Plus c'est précis, plus nous serons rapides.",
				multiline: true,
				initial_value: texte(valeurs.description),
			},
			{ type: "text_input", action_id: "telephone", label: "Téléphone pour vous rappeler (facultatif)", initial_value: texte(valeurs.telephone) },
		],
		submit: { label: "Envoyer la demande", action_id: "envoyer" },
	};
}

const intro = {
	type: "section",
	text: "Un problème, une modification, une question ? Décrivez votre besoin : La Forge reçoit votre demande par e-mail et vous répond rapidement. Vous recevez une copie de votre demande par e-mail : pour nous envoyer une capture d'écran, répondez simplement à cette copie en la joignant.",
};

export function createPlugin(options: Options = {}) {
	return definePlugin({
		id: "forge-maintenance",
		version: "1.0.0",
		displayName: "Maintenance La Forge",
		capabilities: ["email:send"],
		admin: {
			pages: [{ path: "/", label: "Demander une maintenance", icon: "inbox" }],
			widgets: [{ id: "maintenance", size: "third", title: "Besoin d'aide ?" }],
		},
		routes: {
			admin: {
				// Les Éditeurs (rôle du client) y ont accès, pas seulement les Administrateurs
				permission: "plugins:read",
				handler: async (ctx) => {
					const action = (ctx.input ?? {}) as { type?: string; action_id?: string; values?: Valeurs };
					const destinataire = (process.env.FORGE_EMAIL_MAINTENANCE || import.meta.env.FORGE_EMAIL_MAINTENANCE || "").trim();

					// Encadré du tableau de bord
					if (ctx.ui?.surface === "dashboard-widget") {
						return {
							blocks: [
								// Envoi d'e-mails non configuré (EMAIL_SMTP_* vide) : rien ne part, ni réservations ni formulaires
								...(ctx.email
									? []
									: [{ type: "banner", variant: "alert", title: "Les e-mails du site ne partent pas", description: "L'envoi d'e-mails n'est pas encore configuré : vous ne recevez pas les messages des formulaires, réservations ou commandes. Prévenez La Forge. (La Forge : EMAIL_SMTP_* dans le .env du site.)" }]),
								{ type: "section", text: "Un problème sur le site, une modification à faire ? Écrivez à La Forge." },
								{ type: "actions", elements: [{ type: "link", label: "Demander une maintenance", target: { kind: "plugin-page", path: "/" }, appearance: "primary" }] },
							],
						};
					}

					const nonConfigure = {
						type: "banner",
						variant: "alert",
						title: "Adresse de La Forge non configurée",
						description: "La demande ne peut pas être envoyée : contactez La Forge directement. (La Forge : renseigner FORGE_EMAIL_MAINTENANCE dans le .env du site, puis le redémarrer.)",
					};

					// Nouvelle demande après un envoi
					if (action.type === "block_action" && action.action_id === "nouvelle") {
						return { blocks: [{ type: "header", text: "Demander une maintenance" }, intro, ...(destinataire ? [] : [nonConfigure]), formulaire()] };
					}

					if (action.type === "form_submit" && action.action_id === "envoyer") {
						const v = action.values ?? {};
						const description = texte(v.description);
						if (!description) {
							return {
								blocks: [{ type: "header", text: "Demander une maintenance" }, intro, formulaire(v)],
								toast: { message: "Merci de décrire votre demande.", type: "error" },
							};
						}
						if (!destinataire || !ctx.email) {
							return {
								blocks: [{ type: "header", text: "Demander une maintenance" }, intro, nonConfigure, formulaire(v)],
								toast: { message: !destinataire ? "Adresse de La Forge non configurée." : "L'envoi d'e-mails du site n'est pas configuré.", type: "error" },
							};
						}

						const site = ctx.site?.name || "Site";
						const adresse = ctx.site?.url || "";
						const personne = ctx.user ? `${ctx.user.name || ctx.user.email} <${ctx.user.email}>` : "inconnue";
										const urgence = texte(v.urgence) || "Pas pressé";
						const type = texte(v.type) || "Demande";
						const lignes = [
							`Site : ${site}${adresse ? ` (${adresse})` : ""}`,
							`Demandé par : ${personne}`,
							texte(v.telephone) ? `Téléphone : ${texte(v.telephone)}` : "",
							`Type : ${type}`,
							`Urgence : ${urgence}`,
							texte(v.page) ? `Page concernée : ${texte(v.page)}` : "",
							"",
							"Description :",
							description,
						].filter((l, i, t) => l !== "" || (i > 0 && t[i - 1] !== ""));

						try {
							await ctx.email.send({
								to: destinataire,
								replyTo: ctx.user?.email || undefined,
								subject: `[Maintenance${urgence === "Urgent" ? " URGENTE" : ""}] ${site} — ${type}`,
								text: lignes.join("\n"),
							});
							if (ctx.user?.email) {
								await ctx.email.send({
									to: ctx.user.email,
									replyTo: destinataire,
									subject: `Votre demande de maintenance — ${site}`,
									text: [
										"Bonjour,",
										"",
										"La Forge a bien reçu votre demande. Nous revenons vers vous rapidement.",
										"Pour ajouter une précision ou une capture d'écran, répondez simplement à cet e-mail.",
										"",
										"Votre demande :",
										"",
										...lignes,
									].join("\n"),
								});
							}
						} catch (err) {
							ctx.log.error("Demande de maintenance non envoyée", { erreur: String((err as Error)?.message ?? err) });
							return {
								blocks: [{ type: "header", text: "Demander une maintenance" }, intro, formulaire(v)],
								toast: { message: "La demande n'a pas pu être envoyée. Réessayez, ou contactez La Forge directement.", type: "error" },
							};
						}

						return {
							blocks: [
								{ type: "header", text: "Demander une maintenance" },
								{
									type: "banner",
									title: "Demande envoyée",
									description: `La Forge a bien reçu votre demande et vous répond rapidement.${ctx.user?.email ? ` Une copie vous a été envoyée à ${ctx.user.email}.` : ""}`,
								},
								{ type: "actions", elements: [{ type: "button", action_id: "nouvelle", label: "Faire une autre demande" }] },
							],
							toast: { message: "Demande envoyée à La Forge.", type: "success" },
						};
					}

					// Ouverture de la page
					return { blocks: [{ type: "header", text: "Demander une maintenance" }, intro, ...(destinataire ? [] : [nonConfigure]), formulaire()] };
				},
			},
		},
	});
}

export default createPlugin;

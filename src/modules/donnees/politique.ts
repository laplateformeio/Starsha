/**
 * Politique de confidentialité générée à partir de l'état réel du site :
 *   - modules allumés (contact, devis, réservation, agenda, newsletter, boutique, blog, réseaux…) ;
 *   - fournisseurs déclarés dans le .env (envoi d'e-mails, Brevo, Stripe) et réglages (Cal.com, carte) ;
 *   - durées de conservation (Données personnelles › Durées de conservation, durée de chaque formulaire) ;
 *   - coordonnées de « Informations de l'entreprise ».
 * Le client ajoute ce qu'il veut dans Pages du site › Textes › « politique-confidentialite » (affiché à la fin).
 *
 * Modèle La Forge, inspiré des recommandations de la CNIL : à faire relire par un juriste une fois
 * pour l'agence ; le client reste responsable de ses traitements.
 */
import { getEntreeSysteme } from "../../lib/contenus";
import { t } from "../../lib/langue";
import { moduleActif } from "../../lib/modules";
import { getInfos } from "../infos/data";
import forge from "../../../forge.config.json";
import { dureeTexte as dureeFr, fournisseurSmtp } from "./registre";
import { dureesFormulaires, lireReglagesDonnees } from "./serveur";

export type Rubrique = { titre: string; paragraphes?: string[]; liste?: string[] };

const env = (nom: string) => (process.env[nom] || (import.meta.env as Record<string, string | undefined>)[nom] || "").trim();

/** « 3 ans », « 18 mois » dans la langue de la page */
const duree = (mois: number) => (mois % 12 === 0 ? (mois === 12 ? t("1 an") : t("{n} ans", { n: mois / 12 })) : t("{n} mois", { n: mois }));
const dureeJours = (jours: number) => (jours % 365 === 0 && jours >= 365 ? duree((jours / 365) * 12) : jours % 30 === 0 && jours >= 30 ? duree(jours / 30) : t("{n} jours", { n: jours }));

type Fournisseur = { nom: string; role: string; horsUE: boolean };

export async function getPolitique(): Promise<{ rubriques: Rubrique[]; emailDroits: string }> {
	const infos = await getInfos();
	const { durees, emailDroits: emailReglage } = await lireReglagesDonnees();
	const formulaires = await dureesFormulaires();
	const emailDroits = emailReglage || infos.email;
	const responsable = [infos.legal.raisonSociale || infos.nomCommercial, infos.adresseComplete].filter(Boolean).join(", ");
	const actif = (m: string) => moduleActif(m);
	const mesure = (forge as { mesureAudience?: boolean }).mesureAudience === true;
	// Formulaire repéré par son slug (fixe), pas par son nom (modifiable : « Demande de devis »)
	const dureeFormulaire = (slug: string) => {
		const f = formulaires.find((x) => x.slug === slug);
		return f && f.jours > 0 ? dureeJours(f.jours) : t("{n} ans", { n: 3 });
	};

	// Cal.com : seulement si la réservation est en mode Cal.com
	let calcom = false;
	if (actif("reservation")) {
		try {
			const { entry } = await getEntreeSysteme("reglages_resa", "reglages");
			calcom = /cal/i.test(String((entry?.data as Record<string, unknown>)?.mode ?? ""));
		} catch {}
	}

	const collectes: string[] = [];
	const conservation: string[] = [];
	if (actif("contact")) {
		collectes.push(t("Formulaire de contact : nom, e-mail, téléphone (facultatif) et message, pour répondre à votre demande (base légale : votre demande, mesures précontractuelles)."));
		conservation.push(t("Messages du formulaire de contact : {duree}.", { duree: dureeFormulaire("contact") }));
	}
	if (actif("devis")) {
		collectes.push(t("Demande de devis : coordonnées, description du projet, budget, délais et fichiers joints, pour établir votre devis (base légale : mesures précontractuelles)."));
		conservation.push(t("Demandes de devis : {duree}.", { duree: dureeFormulaire("devis") }));
	}
	if (actif("reservation") && !calcom) {
		collectes.push(t("Réservation : nom, e-mail, téléphone, message et rendez-vous choisi, pour organiser le rendez-vous et vous envoyer confirmation et rappel (base légale : exécution du service demandé)."));
		conservation.push(t("Réservations : {duree} après la date du rendez-vous.", { duree: duree(durees.reservations) }));
	}
	if (actif("agenda")) {
		collectes.push(t("Inscription à un événement : nom, e-mail, téléphone (facultatif) et nombre de personnes, pour gérer votre place (base légale : exécution du service demandé)."));
		conservation.push(t("Inscriptions aux événements : {duree} après l'événement.", { duree: duree(durees.inscriptions) }));
	}
	if (actif("newsletter")) {
		collectes.push(t("Newsletter : adresse e-mail, avec la date et la page de votre inscription (preuve de votre accord), pour vous envoyer nos nouvelles (base légale : votre consentement, que vous pouvez retirer à tout moment par le lien de désinscription)."));
		conservation.push(
			durees.desinscrits
				? t("Newsletter : jusqu'à votre désinscription, puis {duree}.", { duree: dureeJours(durees.desinscrits) })
				: t("Newsletter : jusqu'à votre désinscription (adresse effacée dans les 24 heures)."),
		);
	}
	if (actif("paiement")) {
		collectes.push(t("Boutique et paiements : nom, e-mail, téléphone et adresse de livraison, pour traiter votre commande, la livrer et tenir notre comptabilité (base légale : exécution de la commande et obligations légales). Le paiement se fait chez Stripe : nous ne voyons jamais vos coordonnées bancaires."));
		conservation.push(t("Commandes et paiements : {duree} (obligation comptable).", { duree: duree(durees.paiements) }));
	}

	// Destinataires et sous-traitants
	const fournisseurs: Fournisseur[] = [];
	if (infos.legal.hebergeur)
		fournisseurs.push({
			nom: infos.legal.hebergeur.split(/\n| — /)[0].trim(),
			role: t("hébergement du site et des données"),
			horsUE: /États-Unis|USA|United States|Inc\.|LLC/i.test(infos.legal.hebergeur),
		});
	const smtp = fournisseurSmtp(env("EMAIL_SMTP_HOST"));
	if (smtp) fournisseurs.push({ ...smtp, role: t("envoi des e-mails du site (confirmations, réponses)") });
	if (actif("newsletter") && env("NEWSLETTER_OUTIL").toLowerCase() === "brevo") fournisseurs.push({ nom: "Brevo (France)", role: t("gestion de la liste et envoi de la newsletter"), horsUE: false });
	if (actif("newsletter") && env("NEWSLETTER_OUTIL").toLowerCase() === "resend") fournisseurs.push({ nom: "Resend (Resend, Inc., États-Unis)", role: t("gestion de la liste et envoi de la newsletter"), horsUE: true });
	if (actif("paiement") && env("STRIPE_SECRET_KEY")) fournisseurs.push({ nom: "Stripe (Stripe Payments Europe, Irlande)", role: t("paiement en ligne"), horsUE: true });
	if (calcom) fournisseurs.push({ nom: "Cal.com (Cal.com, Inc., États-Unis)", role: t("prise de rendez-vous en ligne"), horsUE: true });

	// Contenus externes (après accord dans le bandeau cookies)
	const externes: string[] = [];
	if (actif("contact") && infos.carteEmbedUrl) externes.push(t("la carte Google Maps"));
	if (actif("blog")) externes.push(t("les vidéos intégrées aux articles (YouTube, Vimeo)"));
	if (actif("reseaux")) externes.push(t("les publications des réseaux sociaux (Instagram, TikTok, YouTube…)"));
	if (calcom) externes.push(t("l'agenda de réservation Cal.com"));

	const rubriques: Rubrique[] = [
		{
			titre: t("Qui est responsable de vos données ?"),
			paragraphes: [
				t("Le responsable du traitement est {responsable}.", { responsable: responsable || t("l'éditeur du site (voir les mentions légales)") }),
				emailDroits ? t("Pour toute question sur vos données ou pour exercer vos droits : {email}.", { email: emailDroits }) : "",
			].filter(Boolean),
		},
		{
			titre: t("Quelles données, et pourquoi ?"),
			paragraphes: [t("Nous ne collectons que les données utiles à chaque service, uniquement quand vous les saisissez vous-même :")],
			liste: collectes.length ? collectes : [t("Ce site ne collecte aucune donnée personnelle par formulaire.")],
		},
		{
			titre: t("Combien de temps sont-elles gardées ?"),
			paragraphes: [t("Passé ces durées, les données sont supprimées automatiquement.")],
			liste: conservation.length ? conservation : [t("Aucune donnée personnelle n'est conservée.")],
		},
		{
			titre: t("Qui peut les voir ?"),
			paragraphes: [
				t("Seules les personnes de notre entreprise qui en ont besoin y ont accès. Nous ne vendons ni ne louons vos données."),
				...(fournisseurs.length ? [t("Nos prestataires techniques les traitent pour notre compte, uniquement pour les besoins du service :")] : []),
			],
			// Pays dans la langue de la page
			liste: fournisseurs.map((f) => `${f.nom.replace(/États-Unis|France|Allemagne|Suisse|Irlande/g, (p) => t(p))} — ${f.role}`),
		},
		...(fournisseurs.some((f) => f.horsUE)
			? [
					{
						titre: t("Transferts hors de l'Union européenne"),
						paragraphes: [
							t("Certains prestataires ci-dessus sont établis hors de l'Union européenne ou appartiennent à un groupe américain. Ces transferts sont encadrés par les garanties prévues par le RGPD : décision d'adéquation de la Commission européenne (Data Privacy Framework) ou clauses contractuelles types."),
						],
					},
				]
			: []),
		{
			titre: t("Cookies et contenus externes"),
			paragraphes: [
				mesure
					? t("Ce site n'utilise aucun cookie publicitaire. La mesure d'audience (statistiques de fréquentation) ne fonctionne qu'avec votre accord. Votre choix dans le bandeau cookies est mémorisé 6 mois dans votre navigateur.")
					: t("Ce site n'utilise aucun cookie publicitaire ni de suivi. Votre choix dans le bandeau cookies est mémorisé 6 mois dans votre navigateur."),
				externes.length
					? t("Certains contenus viennent d'autres sites et ne se chargent qu'avec votre accord : {liste}. Ces sites peuvent alors déposer leurs propres cookies.", { liste: externes.join(", ") })
					: "",
				t("Vous pouvez changer d'avis à tout moment avec le lien « Gérer les cookies » en bas de chaque page."),
			].filter(Boolean),
		},
		{
			titre: t("Vos droits"),
			paragraphes: [
				t("Vous pouvez demander à accéder à vos données, les corriger, les effacer, en limiter l'utilisation, vous y opposer, les récupérer dans un format courant, et retirer votre accord à tout moment."),
				emailDroits ? t("Écrivez-nous à {email} : nous vous répondons dans un délai d'un mois.", { email: emailDroits }) : t("Contactez-nous : nous vous répondons dans un délai d'un mois."),
				t("Si vous estimez que vos droits ne sont pas respectés, vous pouvez adresser une réclamation à la CNIL (www.cnil.fr)."),
			],
		},
		{
			titre: t("Sécurité"),
			paragraphes: [
				t("Le site est servi en connexion chiffrée (HTTPS). L'accès à l'administration est protégé et réservé aux personnes autorisées. Les formulaires sont protégés contre les envois automatiques."),
			],
		},
	];
	return { rubriques, emailDroits };
}

/** Durée lisible en français (page admin, sans contexte de langue) */
export const dureeFrancais = dureeFr;

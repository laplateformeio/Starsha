/**
 * Plugin « Réservations » (module reservation).
 *
 * Page « Gestion des réservations » de l'admin — tout au même endroit, selon le mode choisi :
 *   - Agenda du site : onglets « À valider » (Confirmer / Annuler), « Planning » (semaine) et « Réglages » ;
 *   - Demande : mêmes onglets (une demande est toujours à valider) ;
 *   - Cal.com : boutons vers Cal.com et réglages Cal.com seulement.
 * Les réglages n'affichent que les champs du mode coché. Ils sont enregistrés dans la fiche
 * « Réglages des réservations » (rubrique toujours masquée du menu, voir admin.ts).
 *
 * Encadré du tableau de bord : réservations à confirmer, ou bouton vers Cal.com.
 * E-mail au visiteur quand une réservation passe à « Confirmée » ou « Annulée »
 * (boutons de la page, ou statut changé dans la fiche de la réservation).
 *
 * Droit « content:write » : EmDash l'exige pour lire la fiche avant son enregistrement
 * (content:beforeSave) et pour enregistrer réglages et statuts depuis la page.
 */
import { definePlugin } from "emdash";
import { appliquerMode } from "./admin";
import { ligneAnnulation, reglesAnnulation } from "./annulation";
import { versUtc } from "./ics";
import { marqueEmail } from "../../lib/emails-marques";
import { LANGUE_DEFAUT, LANGUES, infoLangue, t } from "../../lib/langue";
import { euros, paiementActif, stripe, stripeConfigure, stripeEnTest } from "./paiement";
import { JOURS_SEMAINE, ecrireFermetures, ecrireHoraires, heureCourte, lienCalcom, lireFermetures, lireHoraires } from "./saisie";

type Donnees = Record<string, unknown>;
type Fiche = { id: string; slug?: string | null; data: Donnees; createdAt?: string };
type Bloc = Record<string, unknown>;
type Ctx = {
	content?: {
		get: (c: string, id: string) => Promise<Fiche | null>;
		list: (c: string, o?: Record<string, unknown>) => Promise<{ items: Fiche[]; cursor?: string; nextCursor?: string; hasMore?: boolean }>;
		update?: (c: string, id: string, d: Donnees) => Promise<Fiche>;
	};
	email?: { send: (m: Record<string, unknown>) => Promise<void> };
	site?: { name?: string; url?: string };
	log: { warn: (m: string, d?: unknown) => void; error: (m: string, d?: unknown) => void };
	request?: Request;
	cron?: { schedule: (nom: string, o: { schedule: string }) => Promise<void>; list: () => Promise<{ name: string }[]> };
};

const texte = (v: unknown) => (typeof v === "string" ? v.trim() : "");
/** Case à cocher : l'API des plugins renvoie 1 / 0 (base SQLite) là où le site lit true / false */
const coche = (v: unknown, defaut = false) => (v === undefined || v === null || v === "" ? defaut : v === true || v === 1 || v === "1");
const FUSEAU = "Europe/Paris";
const MODES = { agenda: "Agenda du site", demande: "Demande", calcom: "Cal.com" } as const;
type Mode = keyof typeof MODES;
const codeMode = (v: unknown): Mode => (v === MODES.demande ? "demande" : v === MODES.calcom ? "calcom" : "agenda");
const LIEUX = ["Sur place", "À domicile", "En visio"];

const isoDuJour = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSEAU }).format(d);
const ajouterJours = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const formatJour = (iso: string, options: Intl.DateTimeFormatOptions) =>
	new Intl.DateTimeFormat("fr-FR", { ...options, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const dateLongue = (iso: string, intl = "fr-FR") =>
	/^\d{4}-\d{2}-\d{2}$/.test(iso)
		? new Intl.DateTimeFormat(intl, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))
		: iso;

// ── Lecture ──────────────────────────────────────────────────────────────────

/** Toutes les fiches d'une rubrique (par paquets de 100, 2 000 au plus) */
async function toutes(ctx: Ctx, collection: string): Promise<Fiche[]> {
	const fiches: Fiche[] = [];
	let cursor: string | undefined;
	do {
		const page = await ctx.content!.list(collection, { limit: 100, ...(cursor ? { cursor } : {}) });
		fiches.push(...(page.items ?? []));
		cursor = page.nextCursor ?? (page.hasMore ? page.cursor : undefined);
	} while (cursor && fiches.length < 2000);
	return fiches;
}

async function lireReglages(ctx: Ctx) {
	const fiche = (await ctx.content?.list("reglages_resa", { limit: 1 }))?.items?.[0] ?? null;
	const d: Donnees = fiche?.data ?? {};
	return { fiche, d, mode: codeMode(texte(d.mode)) };
}

const parDate = (a: Fiche, b: Fiche) =>
	`${texte(a.data.date)} ${texte(a.data.heure)}`.localeCompare(`${texte(b.data.date)} ${texte(b.data.heure)}`);

// ── E-mail au visiteur ───────────────────────────────────────────────────────

/** Lieu donné au visiteur (même règle que lieuDuRendezVous de data.ts) */
/** Texte des réglages dans une langue (traductions.<code>.<champ>) ; sans traduction : le texte français si garderFrancais, sinon rien (comme data.ts) */
function reglageTraduit(reglages: Donnees, champ: string, code: string, garderFrancais = false) {
	const tr = reglages.traductions && typeof reglages.traductions === "object" ? (reglages.traductions as Record<string, Donnees>)[code] : undefined;
	return texte(tr?.[champ]) || (code === LANGUE_DEFAUT || garderFrancais ? texte(reglages[champ]) : "");
}

/** Lieu donné au visiteur (même règle que lieuDuRendezVous de data.ts) */
function lieuPourVisiteur(reglages: Donnees, d: Donnees, confirmee: boolean, code: string) {
	const lieu = texte(d.lieu);
	if (lieu === "À domicile") return `${t(lieu, undefined, code)}${texte(d.adresse) ? ` : ${texte(d.adresse)}` : ""}`;
	if (lieu === "En visio") return t(lieu, undefined, code);
	const adresse = texte(reglages.adresse_exacte).replace(/\s*\r?\n\s*/g, ", ");
	if (confirmee && adresse) return adresse;
	return reglageTraduit(reglages, "lieu_affiche", code, true) || (lieu ? t(lieu, undefined, code) : "");
}

/** E-mail au visiteur, dans sa langue (champ technique « langue » de la réservation) */
async function prevenirVisiteur(ctx: Ctx, d: Donnees, statut: string, cle?: string | null, origine?: string, rembourse?: number) {
	if (statut !== "Confirmée" && statut !== "Annulée" && statut !== "Rappel") return;
	const email = texte(d.email);
	if (!email || !ctx.email) {
		ctx.log.warn("Réservation : e-mail au client non envoyé (pas d'adresse ou envoi d'e-mails non configuré)");
		return false;
	}
	let entreprise: Donnees = {};
	try {
		entreprise = (await ctx.content?.list("infos", { limit: 1 }))?.items?.[0]?.data ?? {};
	} catch {
		// pas grave : on signe avec le nom du site
	}
	const code = LANGUES.includes(texte(d.langue)) ? texte(d.langue) : LANGUE_DEFAUT;
	const T = (phrase: string, valeurs?: Record<string, string | number>) => t(phrase, valeurs, code);
	const intl = infoLangue(code).intl;
	const nomSite = texte(entreprise.nom_commercial) || ctx.site?.name || "";
	const telephone = texte(entreprise.telephone);
	const heure = intl.startsWith("fr") ? texte(d.heure).replace(":", "h") : texte(d.heure);
	const quand = T("{date} à {heure}", { date: dateLongue(texte(d.date), intl), heure });
	const prestation = texte(d.prestation_nom);
	const rappel = statut === "Rappel";
	const confirmee = statut === "Confirmée" || rappel;
	const { d: reglages } = await lireReglages(ctx);
	const lieu = lieuPourVisiteur(reglages, d, confirmee, code);
	const base = origine || ctx.site?.url;
	const agenda = cle && base && /^[0-9a-f-]{36}$/i.test(cle) ? new URL(`/reservation/api/agenda/${cle}.ics`, base).href : "";
	// Lien d'annulation : dans l'e-mail de confirmation (le rappel part à moins de 24 h)
	const annulation =
		confirmee && !rappel && base
			? ligneAnnulation(
					{
						code: texte(d.code_annulation),
						date: texte(d.date),
						heure: texte(d.heure),
						paye: estPayee(d),
						origine: base,
						regles: reglesAnnulation(reglages),
					},
					code,
				)
			: "";
	const infos = reglageTraduit(reglages, "infos_pratiques", code).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	const appel = telephone ? T(" ou appelez-nous au {tel}", { tel: telephone }) : "";
	try {
		await ctx.email.send({
			to: email,
			replyTo: texte(entreprise.email) || undefined,
			subject: rappel
				? T("Rappel : votre rendez-vous {prestation}, {quand}", { prestation, quand })
				: confirmee
					? T("Réservation confirmée : {prestation}", { prestation })
					: T("Réservation annulée : {prestation}", { prestation }),
			text: [
				T("Bonjour {nom},", { nom: texte(d.nom) }),
				"",
				rappel
					? T("Petit rappel : nous vous attendons pour votre rendez-vous.")
					: confirmee
						? T("Bonne nouvelle : votre réservation est confirmée.")
						: T("Votre réservation a été annulée."),
				marqueEmail(rappel ? "reservation-rappel" : confirmee ? "reservation-confirmee" : "reservation-annulee", code),
				"",
				`${prestation} — ${quand}`,
				...(confirmee && lieu ? [T("Lieu : {lieu}", { lieu })] : []),
				...(confirmee ? infos : []),
				...(confirmee && agenda ? ["", T("Ajouter à mon agenda : {lien}", { lien: agenda })] : []),
				...(annulation ? [...(agenda ? [] : [""]), annulation] : []),
				...(rembourse ? ["", T("Votre paiement de {montant} vous est remboursé : comptez quelques jours selon votre banque.", { montant: euros(rembourse, intl) })] : []),
				"",
				confirmee
					? T("Un empêchement ? Répondez simplement à cet e-mail{appel}.", { appel })
					: T("Pour toute question, ou pour choisir un autre créneau, répondez à cet e-mail{appel}.", { appel }),
				"",
				nomSite,
			].join("\n"),
		});
		return true;
	} catch (err) {
		ctx.log.error("Réservation : e-mail au client non envoyé", { erreur: String((err as Error)?.message ?? err) });
		return false;
	}
}

// ── Rappel la veille ─────────────────────────────────────────────────────────

const HEURE = 3_600_000;
const TACHE_RAPPELS = "rappels";

/** Programme la vérification des rappels toutes les heures (sans effet si c'est déjà fait) */
let rappelsProgrammes = false;
async function programmerRappels(ctx: Ctx) {
	if (rappelsProgrammes || !ctx.cron) return;
	const taches = await ctx.cron.list();
	if (!taches.some((t) => t.name === TACHE_RAPPELS)) await ctx.cron.schedule(TACHE_RAPPELS, { schedule: "@hourly" });
	rappelsProgrammes = true;
}

/**
 * Rappel par e-mail aux visiteurs dont le rendez-vous confirmé est dans moins de 24 h (et plus d'1 h).
 * Une seule fois par réservation (case technique « rappel_envoye »). Pas de rappel pour une réservation
 * faite moins de 36 h avant le rendez-vous : l'e-mail de confirmation vient d'arriver.
 */
export async function envoyerRappels(ctx: Ctx, maintenant = Date.now()) {
	const { d: reglages, mode } = await lireReglages(ctx);
	if (mode === "calcom" || !coche(reglages.rappel, true) || !ctx.content?.update) return 0;
	let envoyes = 0;
	for (const r of await toutes(ctx, "reservations")) {
		const d = r.data;
		if (texte(d.statut) !== "Confirmée" || coche(d.rappel_envoye)) continue;
		if (!/^\d{4}-\d{2}-\d{2}$/.test(texte(d.date)) || !/^\d{2}:\d{2}$/.test(texte(d.heure))) continue;
		const debut = versUtc(texte(d.date), texte(d.heure)).getTime();
		const reste = debut - maintenant;
		if (reste <= HEURE || reste > 24 * HEURE) continue;
		const creee = r.createdAt ? Date.parse(r.createdAt) : 0;
		if (creee && debut - creee < 36 * HEURE) {
			await ctx.content.update("reservations", r.id, { rappel_envoye: true });
			continue;
		}
		// Coché seulement si l'e-mail est parti : en cas de panne, nouvel essai à l'heure suivante
		if (await prevenirVisiteur(ctx, d, "Rappel", r.slug)) {
			envoyes++;
			await ctx.content.update("reservations", r.id, { rappel_envoye: true });
		}
	}
	return envoyes;
}

// ── Onglets ──────────────────────────────────────────────────────────────────

/** « Payé 45,00 € », « Acompte payé 13,50 € », « Remboursé » */
function paiementCourt(d: Donnees) {
	const etat = texte(d.paiement);
	if (!etat || etat === "Non payé") return "";
	const montant = Number(d.montant_paye);
	return Number.isFinite(montant) && montant > 0 && etat !== "Remboursé" ? `${etat} ${euros(Math.round(montant * 100))}` : etat;
}

const lienFiche = (r: Fiche, label: string, appearance?: "primary" | "secondary") => ({
	type: "link",
	label,
	target: { kind: "content", collection: "reservations", id: r.id },
	...(appearance ? { appearance } : {}),
});

const estPayee = (d: Donnees) => ["Payé", "Acompte payé"].includes(texte(d.paiement));

/** Fenêtre « Annuler ce rendez-vous ? » (avec le montant remboursé si la réservation a été payée en ligne) */
const confirmationAnnulation = (d: Donnees, quand: string) => ({
	title: "Annuler ce rendez-vous ?",
	text: `${texte(d.nom)} — ${quand}. Le visiteur recevra un e-mail d'annulation.${estPayee(d) ? ` Son paiement en ligne (${euros(Math.round(Number(d.montant_paye) * 100))}) sera remboursé.` : ""}`,
	confirm: estPayee(d) ? "Annuler et rembourser" : "Annuler le rendez-vous",
	deny: "Retour",
	style: "danger",
});

/** Réservations en attente, à venir : Confirmer / Annuler sur chaque ligne */
function ongletAValider(enAttente: Fiche[], mode: Mode): Bloc[] {
	if (!enAttente.length) {
		return [{ type: "empty", title: "Rien à valider", description: "Les nouvelles demandes de rendez-vous apparaîtront ici.", size: "sm" }];
	}
	return [
		{
			type: "context",
			text:
				mode === "demande"
					? "Vérifiez que le créneau est libre dans votre agenda, puis confirmez ou annulez : le visiteur reçoit un e-mail."
					: "Confirmez ou annulez : le visiteur reçoit un e-mail. Une réservation annulée libère sa place.",
		},
		{
			type: "table",
			page_action_id: "a_valider_page",
			columns: [
				{ key: "quand", label: "Rendez-vous" },
				{ key: "nom", label: "Nom" },
				{ key: "prestation", label: "Prestation" },
				{ key: "contact", label: "Contact" },
				{ key: "confirmer", label: "Valider", format: "element" },
				{ key: "annuler", label: "Refuser", format: "element" },
				{ key: "voir", label: "Fiche", format: "element" },
			],
			rows: enAttente.slice(0, 200).map((r) => {
				const d = r.data;
				const quand = `${formatJour(texte(d.date), { weekday: "short", day: "numeric", month: "short" })} · ${heureCourte(texte(d.heure) || "00:00")}`;
				return {
					quand,
					nom: texte(d.nom),
					prestation: [texte(d.prestation_nom), texte(d.lieu), paiementCourt(d)].filter(Boolean).join(" · "),
					contact: [texte(d.telephone), texte(d.email)].filter(Boolean).join(" · "),
					confirmer: { type: "button", action_id: "confirmer", label: "Confirmer", style: "primary", value: r.id },
					annuler: {
						type: "button",
						action_id: "annuler",
						label: "Annuler",
						style: "danger",
						value: r.id,
						confirm: confirmationAnnulation(d, quand),
					},
					voir: lienFiche(r, "Ouvrir"),
				};
			}),
		},
	];
}

/** Semaine du lundi au dimanche (décalage en semaines depuis la semaine en cours), jour par jour */
function ongletPlanning(reservations: Fiche[], decalage: number): Bloc[] {
	const aujourdhui = isoDuJour();
	const jourSemaine = (new Date(`${aujourdhui}T00:00:00Z`).getUTCDay() + 6) % 7; // lundi = 0
	const lundi = ajouterJours(aujourdhui, decalage * 7 - jourSemaine);
	const dimanche = ajouterJours(lundi, 6);
	const semaine = reservations.filter((r) => !["Annulée", "Paiement en attente"].includes(texte(r.data.statut)) && texte(r.data.date) >= lundi && texte(r.data.date) <= dimanche).sort(parDate);
	const titre = `Semaine du ${formatJour(lundi, { day: "numeric", month: "long" })} au ${formatJour(dimanche, { day: "numeric", month: "long", year: "numeric" })}`;
	const navigation: Bloc = {
		type: "actions",
		elements: [
			{ type: "button", action_id: "semaine", label: "← Semaine précédente", style: "secondary", value: decalage - 1 },
			{ type: "button", action_id: "semaine", label: "Cette semaine", style: decalage === 0 ? "primary" : "secondary", value: 0 },
			{ type: "button", action_id: "semaine", label: "Semaine suivante →", style: "secondary", value: decalage + 1 },
		],
	};
	if (!semaine.length) return [navigation, { type: "header", text: titre }, { type: "empty", title: "Aucun rendez-vous cette semaine", size: "sm" }];

	const parJour = JOURS_SEMAINE.map((_, i) => ajouterJours(lundi, i)).map((jour) => ({ jour, rdv: semaine.filter((r) => texte(r.data.date) === jour) }));
	return [
		navigation,
		{ type: "header", text: titre },
		{
			type: "context",
			text: `${semaine.length} rendez-vous (les annulés ne sont pas affichés). Pour annuler un rendez-vous, utilisez le bouton « Annuler » : le visiteur est prévenu et, s'il a payé en ligne, remboursé automatiquement (changer le statut dans la fiche ne rembourse pas).`,
		},
		...parJour.flatMap(({ jour, rdv }) => {
			const nomJour = formatJour(jour, { weekday: "long", day: "numeric", month: "long" });
			const libelle = `${nomJour.charAt(0).toUpperCase()}${nomJour.slice(1)}${jour === aujourdhui ? " — aujourd'hui" : ""}`;
			if (!rdv.length) return [{ type: "context", text: `${libelle} : aucun rendez-vous` }];
			return [
				{ type: "section", text: `${libelle} : ${rdv.length} rendez-vous` },
				{
					type: "table",
					page_action_id: `planning_${jour}`,
					columns: [
						{ key: "heure", label: "Heure" },
						{ key: "nom", label: "Nom" },
						{ key: "prestation", label: "Prestation" },
						{ key: "statut", label: "Statut", format: "badge" },
						{ key: "annuler", label: "Annuler", format: "element" },
						{ key: "voir", label: "Fiche", format: "element" },
					],
					rows: rdv.map((r) => ({
						heure: heureCourte(texte(r.data.heure) || "00:00"),
						nom: texte(r.data.nom),
						prestation: [texte(r.data.prestation_nom), texte(r.data.lieu), paiementCourt(r.data)].filter(Boolean).join(" · "),
						statut: texte(r.data.statut) === "En attente" ? "À confirmer" : "Confirmé",
						// Rendez-vous à venir (ou du jour) : annulation, avec remboursement s'il a été payé en ligne
						annuler:
							jour >= aujourdhui
								? {
										type: "button",
										action_id: "annuler_planning",
										label: estPayee(r.data) ? "Annuler et rembourser" : "Annuler",
										style: "danger",
										value: `${r.id}|${decalage}`,
										confirm: confirmationAnnulation(r.data, `${formatJour(jour, { weekday: "short", day: "numeric", month: "short" })} · ${heureCourte(texte(r.data.heure) || "00:00")}`),
									}
								: { type: "context", text: "—" },
						voir: lienFiche(r, "Ouvrir"),
					})),
				},
			];
		}),
	];
}

/** Textes des réglages à traduire (site multilingue) */
const TEXTES_TRADUITS: { champ: string; label: string; multiline?: boolean; mode?: "hors-calcom" | "agenda" | "calcom" }[] = [
	{ champ: "titre_formulaire", label: "Titre du formulaire" },
	{ champ: "calcom_bouton", label: "Texte du bouton", mode: "calcom" },
	{ champ: "message_libelle", label: "Libellé du champ message", mode: "hors-calcom" },
	{ champ: "message_aide", label: "Texte d'aide du champ message", mode: "hors-calcom" },
	{ champ: "lieu_affiche", label: "Lieu affiché", mode: "hors-calcom" },
	{ champ: "infos_pratiques", label: "Infos pratiques (une par ligne)", multiline: true, mode: "hors-calcom" },
	{ champ: "message_confirmee", label: "Message quand la réservation est confirmée", multiline: true, mode: "agenda" },
	{ champ: "message_attente", label: "Message quand la demande attend votre validation", multiline: true, mode: "hors-calcom" },
];
const AUTRES_LANGUES = LANGUES.filter((l) => l !== LANGUE_DEFAUT);

/** Champs « … (English) » : vides = texte par défaut traduit du formulaire (ou le texte français pour le lieu) */
function champsTraduits(d: Donnees, hors: (m: Mode) => unknown, seul: (m: Mode) => unknown): Bloc[] {
	const traductions = (d.traductions && typeof d.traductions === "object" ? d.traductions : {}) as Record<string, Donnees>;
	return AUTRES_LANGUES.flatMap((code) =>
		TEXTES_TRADUITS.map((c) => ({
			type: "text_input",
			action_id: `tr_${code}_${c.champ}`,
			label: `${c.label} — ${infoLangue(code).nom}`,
			multiline: c.multiline,
			initial_value: texte(traductions[code]?.[c.champ]),
			...(c.mode === "hors-calcom" ? { condition: hors("calcom") } : c.mode ? { condition: seul(c.mode) } : {}),
		})),
	);
}

/** Réglages : seuls les champs du mode coché s'affichent */
function formulaireReglages(d: Donnees, mode: Mode): Bloc {
	const horaires = ecrireHoraires(d.horaires);
	const hors = (m: Mode) => ({ field: "mode", neq: m });
	const seul = (m: Mode) => ({ field: "mode", eq: m });
	return {
		type: "form",
		block_id: "reglages",
		fields: [
			{
				type: "radio",
				action_id: "mode",
				label: "Mode de réservation",
				initial_value: mode,
				options: [
					{ label: "Agenda du site — le site montre les créneaux libres et compte les places", value: "agenda" },
					{ label: "Demande — le visiteur propose un créneau, vous confirmez (agenda tenu ailleurs)", value: "demande" },
					{ label: "Cal.com — votre agenda Cal.com s'affiche, tout se gère sur Cal.com", value: "calcom" },
				],
			},
			{ type: "toggle", action_id: "ouvert", label: "Réservations en ligne ouvertes", initial_value: coche(d.ouvert, true) },
			{ type: "text_input", action_id: "titre_formulaire", label: "Titre du formulaire", placeholder: "Prendre rendez-vous", initial_value: texte(d.titre_formulaire) },

			// Cal.com
			{ type: "text_input", action_id: "calcom_lien", label: "Lien de votre page Cal.com", placeholder: "https://cal.com/votre-nom/30min", initial_value: texte(d.calcom_lien), condition: seul("calcom") },
			{
				type: "select",
				action_id: "calcom_affichage",
				label: "Affichage du calendrier",
				initial_value: texte(d.calcom_affichage) || "Dans la page",
				options: [
					{ label: "Dans la page", value: "Dans la page" },
					{ label: "Dans une fenêtre (bouton)", value: "Dans une fenêtre (bouton)" },
				],
				condition: seul("calcom"),
			},
			{ type: "text_input", action_id: "calcom_bouton", label: "Texte du bouton (affichage dans une fenêtre)", placeholder: "Choisir un créneau", initial_value: texte(d.calcom_bouton), condition: seul("calcom") },

			// Agenda du site et Demande
			{ type: "toggle", action_id: "confirmation_auto", label: "Confirmer automatiquement", description: "Sinon, chaque réservation attend votre validation (onglet « À valider »).", initial_value: coche(d.confirmation_auto), condition: seul("agenda") },
			{ type: "toggle", action_id: "agenda_commun", label: "Un seul rendez-vous à la fois, toutes prestations confondues", description: "À allumer si vous travaillez seul·e : un rendez-vous pris bloque aussi les autres prestations à la même heure.", initial_value: coche(d.agenda_commun), condition: seul("agenda") },
			{ type: "number_input", action_id: "pause", label: "Pause entre deux rendez-vous, en minutes (0 = aucune, 60 = 1 h)", min: 0, max: 240, initial_value: Number(d.pause ?? 0), condition: seul("agenda") },
			{
				type: "checkbox",
				action_id: "lieux",
				label: "Lieux du rendez-vous proposés au visiteur (aucun = la question n'est pas posée)",
				initial_value: Array.isArray(d.lieux) ? (d.lieux as string[]) : [],
				options: LIEUX.map((l) => ({ label: l, value: l })),
				condition: hors("calcom"),
			},
			...JOURS_SEMAINE.map((jour) => ({
				type: "text_input",
				action_id: `horaires_${jour}`,
				label: `Horaires du ${jour.toLowerCase()}`,
				placeholder: "ex. 9h-12h, 14h-18h — vide = fermé",
				initial_value: horaires[jour],
				condition: hors("calcom"),
			})),
			{
				type: "text_input",
				action_id: "fermetures",
				label: "Fermetures et ouvertures exceptionnelles (une par ligne) : 25/12/2026 · du 01/08/2027 au 15/08/2027 · 27/12/2026 : 10h-16h",
				multiline: true,
				initial_value: ecrireFermetures(d.exceptions),
				condition: hors("calcom"),
			},
			{ type: "number_input", action_id: "pas", label: "Proposer un départ toutes les … minutes (30 = 9h, 9h30, 10h… ; 0 = selon la durée de chaque prestation)", min: 0, max: 240, initial_value: Number(d.pas ?? 0), condition: hors("calcom") },
			{ type: "number_input", action_id: "delai_min", label: "Réservation au plus tard … jours avant (0 = le jour même)", min: 0, max: 365, initial_value: Number(d.delai_min ?? 0), condition: hors("calcom") },
			{ type: "number_input", action_id: "delai_max", label: "Réservation au plus tôt … jours à l'avance", min: 1, max: 730, initial_value: Number(d.delai_max ?? 90), condition: hors("calcom") },
			{ type: "toggle", action_id: "annulation_en_ligne", label: "Le visiteur peut annuler lui-même", description: "Un lien dans l'e-mail de confirmation. Le créneau est libéré et vous recevez un e-mail. Les rendez-vous payés en ligne ne sont pas concernés.", initial_value: reglesAnnulation(d).active, condition: hors("calcom") },
			{ type: "number_input", action_id: "annulation_delai", label: "Annulation possible jusqu'à … heures avant le rendez-vous (0 = jusqu'au dernier moment)", min: 0, max: 720, initial_value: reglesAnnulation(d).delaiHeures, condition: hors("calcom") },
			{ type: "toggle", action_id: "rappel", label: "Envoyer un rappel par e-mail la veille du rendez-vous", description: "Aux réservations confirmées, environ 24 h avant (une seule fois).", initial_value: coche(d.rappel, true), condition: hors("calcom") },
			{ type: "toggle", action_id: "prenom_nom", label: "Demander le prénom et le nom séparément", initial_value: coche(d.prenom_nom), condition: hors("calcom") },
			{ type: "text_input", action_id: "message_libelle", label: "Libellé du champ message", placeholder: "Message", initial_value: texte(d.message_libelle), condition: hors("calcom") },
			{ type: "text_input", action_id: "message_aide", label: "Texte d'aide du champ message", placeholder: "ex. Zones sensibles, grossesse, allergies, première fois…", initial_value: texte(d.message_aide), condition: hors("calcom") },
			{ type: "text_input", action_id: "lieu_affiche", label: "Lieu affiché dans le récapitulatif", placeholder: "ex. Quartier Périer / Prado, Marseille", initial_value: texte(d.lieu_affiche), condition: hors("calcom") },
			{ type: "text_input", action_id: "adresse_exacte", label: "Adresse exacte — envoyée seulement dans l'e-mail de confirmation, jamais affichée sur le site", multiline: true, initial_value: texte(d.adresse_exacte), condition: hors("calcom") },
			{ type: "text_input", action_id: "infos_pratiques", label: "Infos pratiques du récapitulatif (une par ligne)", placeholder: "Règlement sur place", multiline: true, initial_value: texte(d.infos_pratiques), condition: hors("calcom") },
			{ type: "text_input", action_id: "message_confirmee", label: "Message affiché quand la réservation est confirmée", multiline: true, initial_value: texte(d.message_confirmee), condition: seul("agenda") },
			{ type: "text_input", action_id: "message_attente", label: "Message affiché quand la demande attend votre validation", multiline: true, initial_value: texte(d.message_attente), condition: hors("calcom") },
			{ type: "text_input", action_id: "email_notification", label: "E-mail qui reçoit les nouvelles réservations (vide = e-mail de l'entreprise)", initial_value: texte(d.email_notification), condition: hors("calcom") },
			...champsTraduits(d, hors, seul),
			{ type: "text_input", action_id: "webhook_demande", label: "Envoyer aussi chaque demande à cette adresse (webhook Zapier, Make, CRM… — facultatif, https://)", initial_value: texte(d.webhook_demande), condition: seul("demande") },
		],
		submit: { label: "Enregistrer les réglages", action_id: "enregistrer" },
	};
}

/** Boutons vers Cal.com */
function blocsCalcom(d: Donnees, encadre: boolean): Bloc[] {
	const cal = lienCalcom(d.calcom_lien);
	if (!cal) {
		return [
			{
				type: "banner",
				variant: "alert",
				title: "Lien Cal.com manquant",
				description: encadre
					? "Le formulaire de réservation n'apparaît pas sur le site."
					: "Le formulaire de réservation n'apparaît pas sur le site tant qu'un lien valide n'est pas enregistré ci-dessous (ex. https://cal.com/votre-nom/30min).",
			},
		];
	}
	const vers = (chemin: string) => ({ kind: "external", url: `${cal.origin}${chemin}` });
	return [
		{
			type: "section",
			text: encadre
				? "Vos rendez-vous se gèrent sur Cal.com."
				: "Vos rendez-vous, vos horaires et vos prestations se gèrent sur Cal.com (connectez-vous avec votre compte Cal.com). Astuce : pour valider chaque rendez-vous avant qu'il soit confirmé, activez « Requires confirmation » dans les réglages avancés de vos prestations sur Cal.com.",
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
	];
}

// ── Page et encadré ──────────────────────────────────────────────────────────

type Etat = { onglet?: number; semaine?: number };

async function page(ctx: Ctx, etat: Etat = {}): Promise<Bloc[]> {
	const { d, mode } = await lireReglages(ctx);
	const entete: Bloc = { type: "header", text: `Réservations — ${MODES[mode]}` };
	if (mode === "calcom") {
		return [entete, ...blocsCalcom(d, false), { type: "divider" }, { type: "section", text: "Réglages" }, formulaireReglages(d, mode)];
	}
	const reservations = await toutes(ctx, "reservations");
	const aujourdhui = isoDuJour();
	const enAttente = reservations.filter((r) => texte(r.data.statut) === "En attente" && texte(r.data.date) >= aujourdhui).sort(parDate);
	const exporter = {
		type: "actions",
		elements: [
			{
				type: "link",
				label: `Exporter toutes les réservations (Excel, ${reservations.length})`,
				target: { kind: "external", url: new URL("/reservation/reservations.csv", ctx.request?.url ?? "http://localhost").href },
				appearance: "secondary",
			},
		],
	};
	const etatStripe: Bloc = paiementActif()
		? { type: "context", text: `Paiement en ligne : Stripe connecté${stripeEnTest() ? " (mode test : aucun vrai paiement)" : ""}. Il se règle sur chaque prestation (paiement complet ou acompte), en mode Agenda du site. Tous les paiements : Boutique › Gestion des paiements.` }
		: stripeConfigure()
		? { type: "context", text: "Paiement en ligne : éteint (module « paiement » éteint). Les réservations se font sans paiement, même si une prestation demande un acompte." }
		: { type: "context", text: "Paiement en ligne : non configuré. Il faut le module « paiement » allumé et les clés STRIPE_SECRET_KEY et STRIPE_WEBHOOK_SECRET dans le .env du site (voir le README), puis choisir le paiement sur chaque prestation." };
	return [
		entete,
		exporter,
		...(d.ouvert === false ? [{ type: "banner", title: "Réservations fermées", description: "Le formulaire du site indique que les réservations en ligne sont fermées (onglet Réglages)." }] : []),
		{
			type: "tab",
			default_tab: etat.onglet ?? 0,
			panels: [
				{ label: `À valider (${enAttente.length})`, blocks: ongletAValider(enAttente, mode) },
				{ label: "Planning", blocks: ongletPlanning(reservations, etat.semaine ?? 0) },
				{ label: "Réglages", blocks: [...(mode === "agenda" ? [etatStripe] : []), formulaireReglages(d, mode)] },
			],
		},
	];
}

async function encadre(ctx: Ctx): Promise<Bloc[]> {
	const { d, mode } = await lireReglages(ctx);
	if (mode === "calcom") return blocsCalcom(d, true);
	const aujourdhui = isoDuJour();
	const aVenir = (await toutes(ctx, "reservations")).filter((r) => texte(r.data.date) >= aujourdhui);
	return [
		{
			type: "stats",
			items: [
				{ label: "À confirmer", value: String(aVenir.filter((r) => texte(r.data.statut) === "En attente").length) },
				{ label: "Aujourd'hui", value: String(aVenir.filter((r) => texte(r.data.date) === aujourdhui && texte(r.data.statut) !== "Annulée").length) },
			],
		},
		{ type: "actions", elements: [{ type: "link", label: "Gérer les réservations", target: { kind: "plugin-page", path: "/" }, appearance: "primary" }] },
	];
}

// ── Actions ──────────────────────────────────────────────────────────────────

async function changerStatut(ctx: Ctx, id: string, statut: "Confirmée" | "Annulée") {
	const fiche = await ctx.content?.get("reservations", id);
	if (!fiche || !ctx.content?.update) return { message: "Réservation introuvable : rechargez la page.", type: "error" as const };
	if (texte(fiche.data.statut) === statut) return { message: "C'était déjà fait.", type: "info" as const };
	// Annulation d'une réservation payée en ligne : remboursement Stripe du montant payé
	let rembourse = 0;
	const paye = ["Payé", "Acompte payé"].includes(texte(fiche.data.paiement)) && texte(fiche.data.stripe_paiement);
	if (statut === "Annulée" && paye) {
		if (!stripeConfigure()) return { message: "Paiement en ligne non configuré : remboursement impossible. Rien n'est changé.", type: "error" as const };
		try {
			const remb = await stripe().refunds.create(
				{ payment_intent: texte(fiche.data.stripe_paiement), metadata: { reservation: texte(fiche.slug) } },
				{ idempotencyKey: `remboursement-${fiche.id}` },
			);
			rembourse = remb.amount;
		} catch (err) {
			ctx.log.error("Réservation : remboursement refusé par Stripe", { erreur: String((err as Error)?.message ?? err) });
			return { message: "Stripe a refusé le remboursement : rien n'est changé. Vérifiez dans votre tableau de bord Stripe.", type: "error" as const };
		}
	}
	await ctx.content.update("reservations", id, { statut, ...(rembourse ? { paiement: "Remboursé" } : {}) });
	if (rembourse) await journalRembourse(ctx, texte(fiche.data.stripe_paiement));
	const envoye = await prevenirVisiteur(ctx, fiche.data, statut, fiche.slug, ctx.request?.url, rembourse);
	const qui = texte(fiche.data.nom);
	if (rembourse) {
		return envoye
			? { message: `Annulée et remboursée (${euros(rembourse)}) : ${qui} a reçu un e-mail.`, type: "success" as const }
			: { message: `Annulée et remboursée (${euros(rembourse)}), mais l'e-mail n'a pas pu partir : prévenez ${qui} vous-même.`, type: "info" as const };
	}
	return envoye
		? { message: `${statut === "Confirmée" ? "Confirmée" : "Annulée"} : ${qui} a reçu un e-mail.`, type: "success" as const }
		: { message: `${statut === "Confirmée" ? "Confirmée" : "Annulée"}, mais l'e-mail n'a pas pu partir : prévenez ${qui} vous-même.`, type: "info" as const };
}

/** Rubrique Paiements (module paiement) : le paiement de la réservation passe à « Remboursé » */
async function journalRembourse(ctx: Ctx, stripePaiement: string) {
	try {
		const { items } = await ctx.content!.list("paiements", { limit: 100 });
		for (const f of items ?? []) if (texte(f.data.stripe_paiement) === stripePaiement) await ctx.content!.update!("paiements", f.id, { statut: "Remboursé" });
	} catch {
		// module paiement retiré : rien à mettre à jour
	}
}

async function enregistrerReglages(ctx: Ctx, v: Donnees) {
	const { fiche, mode: ancien } = await lireReglages(ctx);
	if (!fiche || !ctx.content?.update) return { message: "Fiche de réglages introuvable : lancez pnpm forge init ou demandez une maintenance.", type: "error" as const };
	const mode = codeMode(MODES[texte(v.mode) as Mode] ?? MODES.agenda);
	const { d: avantReglages } = await lireReglages(ctx);
	const traductions: Record<string, Donnees> = { ...((avantReglages.traductions as Record<string, Donnees>) ?? {}) };
	for (const code of AUTRES_LANGUES) {
		traductions[code] = { ...(traductions[code] ?? {}) };
		for (const c of TEXTES_TRADUITS) {
			const cle = `tr_${code}_${c.champ}`;
			if (cle in v) traductions[code][c.champ] = texte(v[cle]).slice(0, 1000);
		}
	}
	const donnees: Donnees = {
		...(AUTRES_LANGUES.length ? { traductions } : {}),
		mode: MODES[mode],
		ouvert: v.ouvert !== false,
		titre_formulaire: texte(v.titre_formulaire),
	};
	const erreurs: string[] = [];
	if (mode === "calcom") {
		const lien = texte(v.calcom_lien);
		if (lien && !lienCalcom(lien)) erreurs.push("lien Cal.com illisible (ex. https://cal.com/votre-nom/30min)");
		Object.assign(donnees, { calcom_lien: lien, calcom_affichage: texte(v.calcom_affichage) || "Dans la page", calcom_bouton: texte(v.calcom_bouton) });
	} else {
		const horaires = lireHoraires(Object.fromEntries(JOURS_SEMAINE.map((j) => [j, v[`horaires_${j}`]])));
		const fermetures = lireFermetures(v.fermetures);
		erreurs.push(...horaires.erreurs, ...fermetures.erreurs);
		const delaiMin = Math.round(Number(v.delai_min ?? 0));
		const delaiMax = Math.round(Number(v.delai_max ?? 90));
		if (!(delaiMin >= 0 && delaiMin <= 365)) erreurs.push("délai « au plus tard » entre 0 et 365 jours");
		if (!(delaiMax >= 1 && delaiMax <= 730) || delaiMax < delaiMin) erreurs.push("délai « au plus tôt » entre 1 et 730 jours, et plus grand que « au plus tard »");
		const pause = Math.round(Number(v.pause ?? 0));
		if (mode === "agenda" && !(pause >= 0 && pause <= 240)) erreurs.push("pause entre deux rendez-vous : entre 0 et 240 minutes");
		const pas = Math.round(Number(v.pas ?? 0));
		if (!(pas === 0 || (pas >= 5 && pas <= 240))) erreurs.push("départ toutes les … minutes : 0, ou entre 5 et 240");
		const annulationDelai = Math.round(Number(v.annulation_delai ?? 24));
		if (!(annulationDelai >= 0 && annulationDelai <= 720)) erreurs.push("annulation : entre 0 et 720 heures avant");
		const email = texte(v.email_notification);
		if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) erreurs.push("e-mail qui reçoit les réservations illisible");
		const webhook = texte(v.webhook_demande);
		if (mode === "demande" && webhook && !/^https:\/\//.test(webhook)) erreurs.push("l'adresse du webhook doit commencer par https://");
		if (!horaires.lignes.length) erreurs.push("aucun horaire : indiquez au moins un jour d'ouverture");
		Object.assign(donnees, {
			lieux: Array.isArray(v.lieux) ? (v.lieux as string[]).filter((l) => LIEUX.includes(l)) : [],
			horaires: horaires.lignes,
			exceptions: fermetures.lignes,
			pas,
			annulation_en_ligne: v.annulation_en_ligne !== false,
			annulation_delai: annulationDelai,
			delai_min: delaiMin,
			delai_max: delaiMax,
			message_attente: texte(v.message_attente),
			email_notification: email,
			prenom_nom: v.prenom_nom === true,
			rappel: v.rappel !== false,
			message_libelle: texte(v.message_libelle).slice(0, 80),
			message_aide: texte(v.message_aide).slice(0, 160),
			lieu_affiche: texte(v.lieu_affiche).slice(0, 160),
			adresse_exacte: texte(v.adresse_exacte).slice(0, 500),
			infos_pratiques: texte(v.infos_pratiques).slice(0, 1000),
			...(mode === "agenda" ? { confirmation_auto: v.confirmation_auto === true, agenda_commun: v.agenda_commun === true, pause, message_confirmee: texte(v.message_confirmee) } : {}),
			...(mode === "demande" ? { webhook_demande: webhook } : {}),
		});
	}
	if (erreurs.length) return { message: `Rien n'est enregistré : ${erreurs.join(" ; ")}.`, type: "error" as const };
	await ctx.content.update("reglages_resa", fiche.id, donnees);
	try {
		await appliquerMode(MODES[mode]);
	} catch (err) {
		ctx.log.warn("Réservations : menu de l'admin non mis à jour", { erreur: String((err as Error)?.message ?? err) });
	}
	return mode !== ancien
		? { message: `Réglages enregistrés : mode « ${MODES[mode]} ». Rechargez la page pour mettre à jour le menu.`, type: "success" as const }
		: { message: "Réglages enregistrés.", type: "success" as const };
}

/** Statut avant l'enregistrement en cours, par réservation (changement fait dans la fiche) */
const avant = new Map<string, string>();

export function createPlugin() {
	return definePlugin({
		id: "forge-reservation",
		version: "1.0.0",
		displayName: "Réservations",
		capabilities: ["email:send", "content:write"],
		admin: {
			pages: [{ path: "/", label: "Gestion des réservations", icon: "calendar-check", group: "Réservations" }],
			widgets: [{ id: "reservations", size: "third", title: "Réservations" }],
		},
		routes: {
			admin: {
				// Les Éditeurs (rôle du client) y ont accès, pas seulement les Administrateurs
				permission: "plugins:read",
				handler: async (routeCtx) => {
					const ctx = routeCtx as unknown as Ctx;
					try {
						await programmerRappels(ctx).catch((err) => ctx.log.warn("Réservations : rappels non programmés", { erreur: String(err) }));
						if (routeCtx.ui?.surface === "dashboard-widget") return { blocks: await encadre(ctx) };
						const action = (routeCtx.input ?? {}) as { type?: string; action_id?: string; value?: unknown; values?: Donnees };
						if (action.type === "block_action" && (action.action_id === "confirmer" || action.action_id === "annuler")) {
							const toast = await changerStatut(ctx, String(action.value ?? ""), action.action_id === "confirmer" ? "Confirmée" : "Annulée");
							return { blocks: await page(ctx, { onglet: 0 }), toast };
						}
						if (action.type === "block_action" && action.action_id === "annuler_planning") {
							// valeur « <id>|<semaine affichée> » : on revient sur la même semaine du planning
							const [id = "", semaine = "0"] = String(action.value ?? "").split("|");
							const toast = await changerStatut(ctx, id, "Annulée");
							return { blocks: await page(ctx, { onglet: 1, semaine: Math.max(-520, Math.min(520, Math.round(Number(semaine) || 0))) }), toast };
						}
						if (action.type === "block_action" && action.action_id === "semaine") {
							const semaine = Math.max(-520, Math.min(520, Math.round(Number(action.value) || 0)));
							return { blocks: await page(ctx, { onglet: 1, semaine }) };
						}
						if (action.type === "form_submit" && action.action_id === "enregistrer") {
							const toast = await enregistrerReglages(ctx, action.values ?? {});
							return { blocks: await page(ctx, { onglet: 2 }), toast };
						}
						return { blocks: await page(ctx) };
					} catch (err) {
						ctx.log.error("Réservations : page non affichée", { erreur: String((err as Error)?.message ?? err) });
						return { blocks: [{ type: "banner", variant: "error", title: "Réservations indisponibles", description: "Rechargez la page. Si le problème continue, demandez une maintenance." }] };
					}
				},
			},
		},
		hooks: {
			// Nouveau site (forge init) : rappels programmés tout de suite ; sinon, à la première ouverture de l'admin
			"plugin:install": async (_event, ctx) => {
				await programmerRappels(ctx as unknown as Ctx);
			},
			cron: async (event, ctx) => {
				if (event.name !== TACHE_RAPPELS) return;
				const envoyes = await envoyerRappels(ctx as unknown as Ctx);
				if (envoyes) ctx.log.info?.(`Réservations : ${envoyes} rappel(s) envoyé(s)`);
			},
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
				if (ancien === undefined || ancien === statut || ancien === "Paiement en attente") return;
				await prevenirVisiteur(ctx as unknown as Ctx, d, statut, (r as { slug?: string }).slug);
			},
		},
	});
}

export default createPlugin;

/**
 * Module données personnelles — où le site garde des données de personnes (sans dépendance).
 * Sert à la recherche, l'export et l'effacement (droits des personnes), au nettoyage automatique
 * et à la politique de confidentialité. Un module absent (forge remove) est simplement ignoré.
 *
 * Pour un nouveau module qui collecte des données : l'ajouter ici, et dans DUREES si elles
 * doivent être supprimées au bout d'un temps.
 */
export type Stock = {
	collection: string;
	module: string;
	/** libellé dans l'admin (page Données personnelles) */
	libelle: string;
	/** colonne qui contient l'e-mail */
	email: string;
	/** colonnes montrées dans la recherche */
	resume: string[];
	/** nettoyage : colonne date (AAAA-MM-JJ…) comparée à la durée, et clé de la durée dans les réglages */
	purge?: { colonne: string; duree: keyof Durees; condition?: { colonne: string; valeur: string } };
	/** gardé malgré une demande d'effacement (obligation légale) */
	conserver?: string;
};

export type Durees = {
	reservations: number; // mois après le rendez-vous
	inscriptions: number; // mois après l'événement
	paiements: number; // mois après le paiement
	desinscrits: number; // jours après la désinscription
};

/** Durées par défaut (recommandations CNIL) */
export const DUREES: Durees = { reservations: 36, inscriptions: 36, paiements: 120, desinscrits: 0 };

export const STOCKS: Stock[] = [
	{
		collection: "reservations",
		module: "reservation",
		libelle: "Réservations",
		email: "email",
		resume: ["date", "heure", "prestation_nom", "statut"],
		purge: { colonne: "date", duree: "reservations" },
	},
	{
		collection: "inscriptions",
		module: "agenda",
		libelle: "Inscriptions aux événements",
		email: "email",
		resume: ["date_evenement", "title", "statut"],
		purge: { colonne: "date_evenement", duree: "inscriptions" },
	},
	{
		collection: "abonnes",
		module: "newsletter",
		libelle: "Newsletter",
		email: "title",
		resume: ["statut", "source", "consentement"],
		purge: { colonne: "updated_at", duree: "desinscrits", condition: { colonne: "statut", valeur: "Désinscrit" } },
	},
	{
		collection: "paiements",
		module: "paiement",
		libelle: "Paiements",
		email: "email",
		resume: ["created_at", "produit", "montant", "statut"],
		purge: { colonne: "created_at", duree: "paiements" },
		conserver: "Gardés 10 ans : obligation comptable (Code de commerce, art. L123-22). Seuls le téléphone et l'adresse de livraison sont effacés.",
	},
];

/** « 2023-12-23 » : la date limite (AAAA-MM-JJ) pour une durée en mois (ou en jours) avant aujourd'hui */
export function dateLimite(maintenant: Date, duree: number, unite: "mois" | "jours"): string {
	const d = new Date(maintenant);
	if (unite === "mois") d.setUTCMonth(d.getUTCMonth() - duree);
	else d.setUTCDate(d.getUTCDate() - duree);
	return d.toISOString().slice(0, 10);
}

/** Lecture des durées réglées dans l'admin (nombres entiers ≥ 0, sinon la valeur par défaut) */
export function lireDurees(d: Record<string, unknown> | null | undefined): Durees {
	const lire = (cle: keyof Durees) => {
		const n = Number(d?.[`duree_${cle}`]);
		return d?.[`duree_${cle}`] !== null && d?.[`duree_${cle}`] !== undefined && d?.[`duree_${cle}`] !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : DUREES[cle];
	};
	return { reservations: lire("reservations"), inscriptions: lire("inscriptions"), paiements: Math.max(lire("paiements"), 120), desinscrits: lire("desinscrits") };
}

/** « 3 ans », « 18 mois », « 10 ans » */
export function dureeTexte(mois: number): string {
	if (mois % 12 === 0) return mois === 12 ? "1 an" : `${mois / 12} ans`;
	return `${mois} mois`;
}

/** Fournisseur d'envoi d'e-mails d'après EMAIL_SMTP_HOST */
export function fournisseurSmtp(hote: string): { nom: string; horsUE: boolean } | null {
	const h = hote.toLowerCase();
	if (!h) return null;
	const connus: [RegExp, string, boolean][] = [
		[/resend/, "Resend (Resend, Inc., États-Unis)", true],
		[/brevo|sendinblue/, "Brevo (France)", false],
		[/mailjet/, "Mailjet (France)", false],
		[/ovh/, "OVHcloud (France)", false],
		[/gandi/, "Gandi (France)", false],
		[/scaleway/, "Scaleway (France)", false],
		[/o2switch/, "o2switch (France)", false],
		[/ionos|1and1/, "IONOS (Allemagne)", false],
		[/infomaniak/, "Infomaniak (Suisse)", false],
		[/gmail|google/, "Google (Google LLC, États-Unis)", true],
		[/office365|outlook|microsoft/, "Microsoft (États-Unis)", true],
		[/sendgrid/, "Twilio SendGrid (États-Unis)", true],
		[/amazonaws|\bses\b/, "Amazon Web Services (États-Unis)", true],
		[/postmark/, "Postmark (États-Unis)", true],
		[/mailgun/, "Mailgun (États-Unis)", true],
	];
	const trouve = connus.find(([re]) => re.test(h));
	return trouve ? { nom: trouve[1], horsUE: trouve[2] } : { nom: h, horsUE: false };
}

/**
 * Module infos — coordonnées, horaires, réseaux et informations légales.
 * Source unique : l'entrée « coordonnees » de la collection « infos » (éditable par le client).
 *
 *   const infos = await getInfos();
 *   infos.telephone, infos.telHref, infos.adresseComplete, infos.itineraireUrl, infos.reseaux…
 */
import { getEntreeTraduite } from "../../lib/contenus";

export type Reseau = "facebook" | "instagram" | "linkedin" | "tiktok" | "snapchat" | "youtube" | "x" | "pinterest" | "google";

export const RESEAUX_LABELS: Record<Reseau, string> = {
	facebook: "Facebook",
	instagram: "Instagram",
	linkedin: "LinkedIn",
	tiktok: "TikTok",
	snapchat: "Snapchat",
	youtube: "YouTube",
	x: "X (Twitter)",
	pinterest: "Pinterest",
	google: "Google",
};

/** Libellé affiché dans l'admin → type schema.org (données structurées pour Google) */
export const TYPES_ACTIVITE: Record<string, string> = {
	"Entreprise locale (général)": "LocalBusiness",
	"Artisan, bâtiment, rénovation": "HomeAndConstructionBusiness",
	"Beauté, bien-être, massage, coiffure": "HealthAndBeautyBusiness",
	"Santé, paramédical": "MedicalBusiness",
	"Restaurant, café, traiteur": "FoodEstablishment",
	"Commerce, boutique": "Store",
	"Services aux entreprises, conseil": "ProfessionalService",
	"Sport, loisirs": "SportsActivityLocation",
	"Hébergement (gîte, hôtel, chambres d'hôtes)": "LodgingBusiness",
	"Auto, moto": "AutomotiveBusiness",
	"Formation, cours, école": "EducationalOrganization",
};

type Raw = Record<string, any>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function getInfos() {
	const { entry } = await getEntreeTraduite("infos", "coordonnees");
	const d: Raw = (entry?.data as Raw) ?? {};

	const telephone = str(d.telephone);
	const adresse = str(d.adresse);
	const codePostal = str(d.code_postal);
	const ville = str(d.ville);
	const adresseComplete = [adresse, [codePostal, ville].filter(Boolean).join(" ")].filter(Boolean).join(", ");
	const whatsapp = str(d.whatsapp).replace(/\D/g, "");

	return {
		/** Attributs d'édition visuelle (à étaler sur l'élément affiché) */
		edit: (entry?.edit ?? {}) as Record<string, Record<string, string>>,
		id: (entry?.data as Raw)?.id as string | undefined,
		nomCommercial: str(d.nom_commercial),
		/** Slogan, traduit dans chaque langue (titre de l'accueil et description par défaut) */
		slogan: str(d.slogan),
		/** Type schema.org (LocalBusiness, HealthAndBeautyBusiness…) choisi dans « Type d'activité » */
		typeActivite: TYPES_ACTIVITE[str(d.type_activite)] ?? "LocalBusiness",
		/** Logo et favicon : objets image EmDash (afficher avec <Image image={…} /> ou mediaUrl()) */
		logo: (d.logo ?? null) as Record<string, any> | null,
		favicon: (d.favicon ?? null) as Record<string, any> | null,
		telephone,
		telHref: telephone ? `tel:${telephone.replace(/[^\d+]/g, "").replace(/^0/, "+33")}` : "",
		email: str(d.email),
		whatsapp,
		whatsappHref: whatsapp ? `https://wa.me/${whatsapp}` : "",
		adresse,
		codePostal,
		ville,
		adresseComplete,
		zoneIntervention: str(d.zone_intervention),
		/** URL d'intégration Google Maps (sans clé API) */
		carteEmbedUrl: adresseComplete ? `https://www.google.com/maps?q=${encodeURIComponent(adresseComplete)}&output=embed` : "",
		/** Lien « Itinéraire » (ouvre Google Maps / l'app sur mobile) */
		itineraireUrl: adresseComplete ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(adresseComplete)}` : "",
		horaires: (Array.isArray(d.horaires) ? d.horaires : []) as { jours: string; heures: string }[],
		horairesNote: str(d.horaires_note),
		reseaux: (Array.isArray(d.reseaux) ? d.reseaux : [])
			.filter((r: Raw) => r?.url)
			.map((r: Raw) => ({ reseau: r.reseau as Reseau, url: r.url as string, label: RESEAUX_LABELS[r.reseau as Reseau] ?? r.reseau })),
		legal: {
			raisonSociale: str(d.raison_sociale),
			formeJuridique: str(d.forme_juridique),
			capital: str(d.capital),
			siret: str(d.siret),
			rcs: str(d.rcs),
			tva: str(d.tva),
			directeurPublication: str(d.directeur_publication),
			hebergeur: str(d.hebergeur),
		},
	};
}

export type Infos = Awaited<ReturnType<typeof getInfos>>;

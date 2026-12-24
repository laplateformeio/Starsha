/**
 * Repère glissé dans le texte des e-mails envoyés aux visiteurs, à la place du « petit mot » que le
 * client peut écrire dans l'admin › E-mails. Le module emails (plugin, hook email:beforeSend) le
 * remplace par ce petit mot dans la bonne langue — ou le retire — et met l'e-mail en page.
 *
 *   text: [t("Bonjour {nom},", …), "", t("Votre réservation est confirmée."), marqueEmail("reservation-confirmee", code), …]
 *
 * Sans fonction ni dépendance : utilisable dans les plugins comme dans les pages.
 */
export type TypeEmail =
	| "reservation-recue"
	| "reservation-confirmee"
	| "reservation-rappel"
	| "reservation-annulee"
	| "commande"
	| "abonnement"
	| "commande-envoyee"
	| "inscription-agenda"
	| "newsletter-bienvenue"
	/** e-mail au visiteur sans petit mot (remboursement…) : signature seulement */
	| "visiteur";

export const marqueEmail = (type: TypeEmail, langue: string) => `⟦forge:${type}:${langue}⟧`;

export const MARQUE_EMAIL = /^⟦forge:([a-z-]+):([a-z]{2,3})⟧$/;

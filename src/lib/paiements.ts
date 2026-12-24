/**
 * Journal des paiements du site (rubrique « Paiements » du module paiement) : achats, abonnements
 * et acomptes de réservation au même endroit. Sans le module paiement : ne fait rien.
 * Une fiche par paiement, identifiée par la référence Stripe (session) : un paiement notifié deux fois
 * n'est enregistré qu'une fois.
 */
import { getCollectionSysteme, getEntreeSysteme } from "./contenus";
import { emdashServeur } from "./emdash-serveur";
import { moduleActif } from "./modules";

export type Paiement = {
	reference: string;
	type: "Achat" | "Abonnement" | "Réservation";
	statut: string;
	produit: string;
	montant: number; // centimes
	nom?: string;
	email?: string;
	telephone?: string;
	adresse_livraison?: string;
	produit_id?: string;
	stripe_paiement?: string;
	stripe_abonnement?: string;
	stripe_client?: string;
	langue?: string;
	/** Réservation : clé de la réservation ; fichier : clé du lien de téléchargement */
	lien?: string;
};

/** Identifiant (slug) de la fiche d'un paiement : sa référence Stripe */
export const slugPaiement = (reference: string) => reference.toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 120);
const slug = slugPaiement;

export async function enregistrerPaiement(locals: { emdash?: any }, p: Paiement) {
	if (!moduleActif("paiement")) return null;
	try {
		const { entry } = await getEntreeSysteme("paiements", slug(p.reference));
		if (entry) return String((entry.data as Record<string, unknown>)?.id ?? entry.id);
		const jour = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short" }).format(new Date());
		const res = await emdashServeur(locals).handleContentCreate("paiements", {
			slug: slug(p.reference),
			status: "published",
			data: {
				...p,
				title: `${jour} · ${p.nom || p.email || "?"} · ${p.produit}`,
				montant: p.montant / 100,
			},
		});
		if (!res?.success) console.error("[paiement] paiement non enregistré dans l'admin :", res?.error);
		return res?.success ? String(res.data?.item?.id ?? "") : null;
	} catch (err) {
		console.error("[paiement] paiement non enregistré dans l'admin :", err);
		return null;
	}
}

/** Change le statut des paiements liés à un paiement Stripe (ex. réservation annulée et remboursée) */
export async function statutPaiement(locals: { emdash?: any }, stripePaiement: string, statut: string) {
	if (!moduleActif("paiement") || !stripePaiement) return;
	try {
		const { entries } = await getCollectionSysteme("paiements", { limit: 10, where: { stripe_paiement: stripePaiement } });
		for (const e of entries as any[]) await emdashServeur(locals).handleContentUpdate("paiements", String(e.data?.id ?? e.id), { data: { statut } });
	} catch (err) {
		console.error("[paiement] statut du paiement non mis à jour :", err);
	}
}

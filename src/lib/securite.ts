/**
 * Protection des formulaires publics du site (inscriptions, newsletter, annulation…).
 *
 *  - origineAutorisee : refuse un formulaire envoyé depuis un autre site (un site tiers ne peut
 *    pas inscrire ses visiteurs à la newsletter du client à leur insu) ;
 *  - limiteAtteinte : au plus LIMITE envois par adresse IP et par formulaire sur FENETRE
 *    (un robot ne peut pas inscrire des milliers d'adresses et épuiser le quota d'e-mails) ;
 *  - celluleCsv : cellule d'export Excel sans formule exécutable ;
 *  - cheminSur : chemin de retour limité aux pages du site (pas de redirection vers un autre site).
 *
 * Les compteurs sont en mémoire : ils repartent de zéro au redémarrage du site, ce qui suffit
 * pour un site vitrine sur un seul serveur.
 */

const LIMITE = 8;
const FENETRE = 10 * 60 * 1000; // 10 minutes

/** Le formulaire vient-il du site lui-même ? (en-têtes envoyés par tous les navigateurs récents) */
export function origineAutorisee(request: Request, url: URL): boolean {
	if (request.headers.get("sec-fetch-site") === "cross-site") return false;
	const origine = request.headers.get("origin");
	if (!origine) return true; // pas d'en-tête : outil en ligne de commande, vieux navigateur
	// « null » : page sans adresse (iframe isolée, fichier local), moyen classique d'envoyer un formulaire en douce
	if (origine === "null") return false;
	let hote: string;
	try {
		hote = new URL(origine).host;
	} catch {
		return false;
	}
	// Derrière un reverse proxy, l'adresse vue par le site peut différer : on accepte aussi SITE_URL
	const permis = [url.host, request.headers.get("x-forwarded-host"), hoteDe(process.env.SITE_URL)].filter(Boolean);
	return permis.includes(hote);
}

const hoteDe = (adresse?: string) => {
	try {
		return adresse ? new URL(adresse).host : null;
	} catch {
		return null;
	}
};

/**
 * Adresse IP du visiteur, pour la limite d'envois.
 * On prend la DERNIÈRE adresse de X-Forwarded-For : c'est celle ajoutée par notre reverse proxy.
 * Les premières peuvent être écrites par le visiteur lui-même (un robot changerait d'adresse à chaque envoi).
 * Le site doit donc être joignable uniquement par le reverse proxy (port lié à 127.0.0.1, voir docker-compose.yml).
 */
export function adresseIp(request: Request, clientAddress: () => string): string {
	const transmise = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
	if (transmise) return transmise;
	try {
		return clientAddress();
	} catch {
		return "inconnue";
	}
}

const envois = new Map<string, number[]>();

/** Enregistre un envoi et indique si la limite est dépassée pour cette adresse et ce formulaire */
export function limiteAtteinte(ip: string, chemin: string, maintenant = Date.now()): boolean {
	// Un compteur par formulaire : /agenda/<événement>/inscription compte comme un seul formulaire
	const cle = `${ip} ${chemin.replace(/^\/agenda\/[^/]+\/inscription$/, "/agenda/*/inscription")}`;
	const recents = (envois.get(cle) ?? []).filter((t) => maintenant - t < FENETRE);
	recents.push(maintenant);
	envois.set(cle, recents);
	if (envois.size > 5000) {
		for (const [k, liste] of envois) if (liste.every((t) => maintenant - t >= FENETRE)) envois.delete(k);
	}
	return recents.length > LIMITE;
}

/** Cellule CSV entre guillemets ; une formule (=, +, -, @) est désactivée par une apostrophe */
export function celluleCsv(valeur: unknown): string {
	let texte = String(valeur ?? "");
	// Un numéro de téléphone (« +33 6 12 34 56 78 ») reste tel quel : seuls chiffres, espaces et . ( ) -
	if (/^[=+\-@\t\r]/.test(texte) && !/^[+\-]?[\d\s.()-]+$/.test(texte)) texte = `'${texte}`;
	return `"${texte.replace(/"/g, '""')}"`;
}

/** Chemin de retour sûr : uniquement une page de ce site (jamais « //autre-site » ni « /\autre-site ») */
export function cheminSur(brut: unknown, parDefaut = "/"): string {
	const texte = String(brut ?? "");
	if (!texte.startsWith("/") || texte.startsWith("//") || texte.includes("\\") || /[\u0000-\u001f]/.test(texte)) return parDefaut;
	try {
		const url = new URL(texte, "http://site.local");
		return url.host === "site.local" ? url.pathname + url.hash : parDefaut;
	} catch {
		return parDefaut;
	}
}

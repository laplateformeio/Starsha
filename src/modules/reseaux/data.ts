/**
 * Module réseaux — publications (vidéos, photos) ajoutées par la cliente avec leur lien.
 *
 *  - Vidéos TikTok, YouTube, Instagram (reels et publications) et Facebook : lues sur le site,
 *    dans une fenêtre, après consentement (lecteurs officiels intégrables, sans API ni compte).
 *  - Snapchat : la publication s'ouvre sur le réseau (pas de lecteur intégrable).
 *  - Miniature automatique pour TikTok et YouTube si aucune image n'est fournie ;
 *    pour Instagram, Facebook et Snapchat, la cliente fournit l'image.
 */
import type { ImageValue } from "emdash";
import { getListe } from "../../lib/contenus";

export type Reseau = "Instagram" | "TikTok" | "Snapchat" | "Facebook" | "YouTube";

export type Publication = {
	id: string;
	legende: string;
	type: "Vidéo" | "Photo";
	reseau: Reseau;
	lien: string;
	/** Image EmDash (objet) fournie par la cliente */
	image: ImageValue | null;
	/** Miniature distante récupérée automatiquement (TikTok, YouTube) */
	miniature: string | null;
	/** Adresse du lecteur intégré, si la vidéo peut se lire sur le site */
	lecteur: string | null;
};

const idTikTok = (url: string) => url.match(/tiktok\.com\/.*\/video\/(\d+)/)?.[1] ?? null;
const codeInstagram = (url: string) => url.match(/instagram\.com\/(?:[\w.]+\/)?(reels?|p|tv)\/([\w-]+)/);
const estVideoFacebook = (url: string) => /facebook\.com\/.*(videos?|watch|reel)|fb\.watch\//.test(url);

// Liens courts TikTok (vm.tiktok.com/…, tiktok.com/t/…) : on suit la redirection pour trouver la vraie adresse
const redirections = new Map<string, string>();
async function lienComplet(lien: string): Promise<string> {
	if (!/vm\.tiktok\.com|vt\.tiktok\.com|tiktok\.com\/t\//.test(lien)) return lien;
	if (redirections.has(lien)) return redirections.get(lien)!;
	try {
		const r = await fetch(lien, { redirect: "follow", signal: AbortSignal.timeout(3000) });
		redirections.set(lien, r.url || lien);
	} catch {
		return lien;
	}
	return redirections.get(lien)!;
}

function lecteurPour(reseau: string, lien: string): string | null {
	if (reseau === "TikTok") {
		const id = idTikTok(lien);
		return id ? `https://www.tiktok.com/player/v1/${id}` : null;
	}
	if (reseau === "YouTube") {
		const id = idYouTube(lien);
		return id ? `https://www.youtube-nocookie.com/embed/${id}` : null;
	}
	if (reseau === "Instagram") {
		const m = codeInstagram(lien);
		return m ? `https://www.instagram.com/${m[1] === "reels" ? "reel" : m[1]}/${m[2]}/embed/` : null;
	}
	if (reseau === "Facebook" && estVideoFacebook(lien)) {
		return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(lien)}&show_text=false`;
	}
	return null;
}
const idYouTube = (url: string) =>
	url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/)?.[1] ?? null;

// Miniatures TikTok gardées en mémoire 12 h (évite d'interroger TikTok à chaque visite)
const cache = new Map<string, { url: string | null; expire: number }>();
async function miniatureTikTok(lien: string): Promise<string | null> {
	const enCache = cache.get(lien);
	if (enCache && enCache.expire > Date.now()) return enCache.url;
	let url: string | null = null;
	try {
		const r = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(lien)}`, { signal: AbortSignal.timeout(3000) });
		if (r.ok) url = ((await r.json()) as { thumbnail_url?: string }).thumbnail_url ?? null;
	} catch {
		/* TikTok injoignable : pas de miniature */
	}
	cache.set(lien, { url, expire: Date.now() + 12 * 3600 * 1000 });
	return url;
}

export async function getPublications(opts: { reseau?: Reseau; limite?: number } = {}): Promise<Publication[]> {
	let liste = await getListe("publications");
	if (opts.reseau) liste = liste.filter((p) => p.reseau === opts.reseau);
	if (opts.limite) liste = liste.slice(0, opts.limite);

	return Promise.all(
		liste.map(async (p) => {
			const lien = (await lienComplet(String(p.lien ?? "").trim())).trim();
			const tiktok = p.reseau === "TikTok" ? idTikTok(lien) : null;
			const youtube = p.reseau === "YouTube" ? idYouTube(lien) : null;
			const lecteur = p.type === "Photo" ? null : lecteurPour(p.reseau, lien);
			let miniature: string | null = null;
			if (!p.image && tiktok) miniature = await miniatureTikTok(lien);
			if (!p.image && youtube) miniature = `https://i.ytimg.com/vi/${youtube}/hqdefault.jpg`;
			return {
				id: String(p.id ?? p.title),
				legende: p.title,
				type: p.type === "Photo" ? "Photo" : "Vidéo",
				reseau: p.reseau,
				lien,
				image: p.image ?? null,
				miniature,
				lecteur,
			} satisfies Publication;
		}),
	);
}

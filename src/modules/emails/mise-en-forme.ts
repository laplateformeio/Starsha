/**
 * Module emails — mise en page des e-mails du site (fonctions sans dépendance, testées).
 *
 * Tous les e-mails du site sont écrits en texte simple (réservations, boutique, agenda, formulaires…).
 * Juste avant l'envoi, ils passent ici (plugin.ts, hook email:beforeSend) :
 *   - le repère ⟦forge:type:langue⟧ est remplacé par le « petit mot » du client (admin › E-mails),
 *     ou retiré ;
 *   - la dernière ligne (nom de l'entreprise) devient la signature du client, s'il en a écrit une ;
 *   - une version HTML est ajoutée : bandeau avec le logo, couleur du site, boutons pour les liens
 *     « Texte : https://… », encadré pour les détails, pied de page avec les coordonnées.
 * Le texte simple reste envoyé avec (messageries qui n'affichent pas le HTML).
 */
import { MARQUE_EMAIL } from "../../lib/emails-marques";

export type Identite = {
	nom: string;
	logo?: string | null; // URL absolue
	couleur: string; // #rrggbb
	couleurTexte: string; // texte sur la couleur
	adresse?: string;
	telephone?: string;
	email?: string;
	site?: string; // URL
	pied?: string; // texte libre du client
};

export type Reglages = {
	signature?: string;
	intros?: Record<string, string>;
};

const echapper = (s: string) =>
	s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const URL_SEULE = /^(.{1,80}?)\s?:\s*(https?:\/\/\S+)$/;
const URL_DANS = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g;

const liens = (s: string, couleur: string) =>
	echapper(s).replace(URL_DANS, (u) => `<a href="${u}" style="color:${couleur};text-decoration:underline">${u}</a>`);

/** Repère, petit mot et signature : le texte final (sans HTML) */
export function completerTexte(texte: string, reglages: (langue: string) => Reglages, nomEntreprise: string): { texte: string; langue: string | null } {
	const lignes = texte.split(/\r?\n/);
	const i = lignes.findIndex((l) => MARQUE_EMAIL.test(l.trim()));
	if (i < 0) return { texte, langue: null };
	const [, type, langue] = lignes[i].trim().match(MARQUE_EMAIL)!;
	const r = reglages(langue);
	const intro = (r.intros?.[type] ?? "").trim();
	if (intro) lignes.splice(i, 1, "", ...intro.split(/\r?\n/));
	else lignes.splice(i, 1);
	// Signature : remplace le dernier paragraphe (« À bientôt, » + nom de l'entreprise) s'il finit par le nom
	const signature = (r.signature ?? "").trim();
	let fin = lignes.length - 1;
	while (fin >= 0 && !lignes[fin].trim()) fin--;
	if (signature && fin >= 0 && nomEntreprise.trim() && lignes[fin].trim() === nomEntreprise.trim()) {
		let debut = fin;
		while (debut > 0 && lignes[debut - 1].trim()) debut--;
		lignes.splice(debut, fin - debut + 1, ...signature.split(/\r?\n/));
	}
	// Lignes vides en double (repère retiré)
	const propre = lignes.join("\n").replace(/\n{3,}/g, "\n\n").trim();
	return { texte: propre, langue };
}

/**
 * E-mails du plugin Formulaires (contact, devis) : écrits en anglais par EmDash → en français,
 * date lisible (heure de Paris), cases cochées « oui ».
 */
export function franciserFormulaire(m: { subject: string; text: string; replyTo?: string }) {
	const date = (iso: string) => {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		const f = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).formatToParts(d);
		const v = (t: string) => f.find((x) => x.type === t)?.value ?? "";
		return `${v("day")} ${v("month")} ${v("year")} à ${v("hour")}h${v("minute")}`;
	};
	const subject = m.subject
		.replace(/^New submission: (.*)$/, "Nouvelle demande : $1")
		.replace(/^Daily digest: (.*) \((\d+) new\)$/, (_, f, n) => `Résumé du jour : ${f} (${n} nouvelle${n === "1" ? "" : "s"})`);
	const text = m.text
		.split("\n")
		.map((l) =>
			l
				.replace(/^New submission for "(.*)"$/, "Nouvelle demande envoyée avec le formulaire « $1 ».")
				.replace(/^Attached files:$/, "Fichiers joints (à voir dans l'admin › Forms) :")
				.replace(/^Submitted at: (\S+)$/, (_, iso) => `Reçue le ${date(iso)}`)
				.replace(/^(.{1,300}): true$/, "$1 : oui")
				.replace(/^(.{1,300}): false$/, "$1 : non")
				.replace(/^([^:]{0,119}[^\s:]): (.+)$/, "$1 : $2"),
		)
		.join("\n");
	const reponse = m.replyTo ? `\n\nPour répondre, répondez simplement à cet e-mail : il partira à ${m.replyTo}.` : "";
	return { subject, text: text + reponse };
}

/** Version HTML d'un e-mail en texte simple */
export function versHtml(texte: string, sujet: string, id: Identite, langue = "fr"): string {
	const blocs = texte.split(/\n\s*\n/).map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
	let bouton = 0;
	const contenu = blocs
		.map((bloc, n) => {
			// « Texte : https://… » seul dans son bloc → bouton (le premier) ou lien
			if (bloc.length === 1 && URL_SEULE.test(bloc[0])) {
				const [, label, url] = bloc[0].match(URL_SEULE)!;
				const sur = echapper(url);
				if (bouton++ === 0)
					return `<p style="margin:24px 0"><a href="${sur}" style="display:inline-block;background:${id.couleur};color:${id.couleurTexte};text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">${echapper(label)}</a></p>`;
				return `<p style="margin:0 0 16px"><a href="${sur}" style="color:${id.couleur};font-weight:600">${echapper(label)}</a></p>`;
			}
			// Plusieurs liens « Texte : https://… » à la suite → liste de liens (le premier de l'e-mail en bouton)
			if (bloc.every((l) => URL_SEULE.test(l)))
				return bloc
					.map((l) => {
						const [, label, url] = l.match(URL_SEULE)!;
						return bouton++ === 0
							? `<p style="margin:24px 0 12px"><a href="${echapper(url)}" style="display:inline-block;background:${id.couleur};color:${id.couleurTexte};text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">${echapper(label)}</a></p>`
							: `<p style="margin:0 0 12px"><a href="${echapper(url)}" style="color:${id.couleur};font-weight:600">${echapper(label)}</a></p>`;
					})
					.join("\n");
			const lignes = bloc.map((l) => {
				const m = l.match(URL_SEULE);
				return m ? `<a href="${echapper(m[2])}" style="color:${id.couleur};font-weight:600">${echapper(m[1])}</a>` : liens(l, id.couleur);
			});
			// Bloc de plusieurs lignes au milieu de l'e-mail (prestation, date, lieu…) → encadré
			if (bloc.length > 1 && n > 0 && n < blocs.length - 1)
				return `<div style="margin:0 0 16px;padding:14px 18px;border-left:4px solid ${id.couleur};background:#f6f6f7;border-radius:6px">${lignes.join("<br>")}</div>`;
			return `<p style="margin:0 0 16px">${lignes.join("<br>")}</p>`;
		})
		.join("\n");
	const entete = id.logo
		? `<img src="${echapper(id.logo)}" alt="${echapper(id.nom)}" style="max-height:56px;max-width:220px;height:auto;border:0">`
		: `<span style="font-size:20px;font-weight:700;color:${id.couleur}">${echapper(id.nom)}</span>`;
	const coordonnees = [id.adresse, id.telephone, id.email].filter(Boolean).map((x) => echapper(x!)).join(" · ");
	const pied = [
		id.pied ? `<p style="margin:0 0 8px">${echapper(id.pied).replace(/\n/g, "<br>")}</p>` : "",
		`<p style="margin:0 0 4px;font-weight:600">${echapper(id.nom)}</p>`,
		coordonnees ? `<p style="margin:0 0 4px">${coordonnees}</p>` : "",
		id.site ? `<p style="margin:0"><a href="${echapper(id.site)}" style="color:#6b7280">${echapper(id.site.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a></p>` : "",
	].join("");
	return `<!DOCTYPE html>
<html lang="${echapper(langue)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${echapper(sujet)}</title></head>
<body style="margin:0;padding:0;background:#f1f1f3">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f1f3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border-top:5px solid ${id.couleur}">
<tr><td style="padding:24px 32px 8px">${entete}</td></tr>
<tr><td style="padding:16px 32px 24px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55;color:#1c1917">
${contenu}
</td></tr>
<tr><td style="padding:18px 32px 24px;border-top:1px solid #ececef;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.5;color:#6b7280">${pied}</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

/**
 * Module réservation — fichier .ics d'un rendez-vous (bouton « Ajouter à mon agenda »
 * et lien des e-mails). Sans dépendance à EmDash : testé dans reservation.test.ts.
 */

/** Décalage (minutes) d'un fuseau horaire par rapport à UTC à un instant donné */
function decalage(instant: number, fuseau: string) {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-US", { timeZone: fuseau, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
			.formatToParts(new Date(instant))
			.map((p) => [p.type, p.value]),
	);
	const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
	return (local - instant) / 60_000;
}

/** « 2026-12-23 » + « 14:30 » à Paris → instant UTC (heure d'été comprise) */
export function versUtc(date: string, heure: string, fuseau = "Europe/Paris"): Date {
	const [a, m, j] = date.split("-").map(Number);
	const [h, min] = heure.split(":").map(Number);
	const naif = Date.UTC(a, m - 1, j, h, min);
	let instant = naif - decalage(naif, fuseau) * 60_000;
	instant = naif - decalage(instant, fuseau) * 60_000; // second passage : changement d'heure
	return new Date(instant);
}

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsTexte = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
const encodeur = new TextEncoder();

/** Lignes de 75 octets au plus, repliées sans couper un caractère accentué */
function replier(ligne: string) {
	const morceaux: string[] = [];
	let courant = "";
	for (const c of ligne) {
		if (encodeur.encode(courant + c).length > (morceaux.length ? 74 : 75)) {
			morceaux.push(courant);
			courant = "";
		}
		courant += c;
	}
	morceaux.push(courant);
	return morceaux.join("\r\n ");
}

export function icsReservation(r: {
	uid: string;
	date: string;
	heure: string;
	duree: number;
	titre: string;
	lieu?: string;
	description?: string;
	organisateur: string;
	annulee?: boolean;
}) {
	const debut = versUtc(r.date, r.heure);
	const fin = new Date(debut.getTime() + r.duree * 60_000);
	const lignes = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		`PRODID:-//${icsTexte(r.organisateur)}//Reservation//FR`,
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		`UID:${r.uid}`,
		`DTSTAMP:${icsDate(new Date())}`,
		`DTSTART:${icsDate(debut)}`,
		`DTEND:${icsDate(fin)}`,
		`SUMMARY:${icsTexte(r.titre)}`,
		...(r.description ? [`DESCRIPTION:${icsTexte(r.description)}`] : []),
		...(r.lieu ? [`LOCATION:${icsTexte(r.lieu)}`] : []),
		...(r.annulee ? ["STATUS:CANCELLED"] : []),
		"END:VEVENT",
		"END:VCALENDAR",
	];
	return lignes.map(replier).join("\r\n") + "\r\n";
}

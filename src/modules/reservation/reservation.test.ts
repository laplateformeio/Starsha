/**
 * Module réservation. Les tests « créneaux », « horaires » et « jeton » viennent du projet
 * laforge-booking (tests/int/booking-payload.int.spec.ts), adaptés aux identifiants texte d'EmDash.
 */
import { describe, expect, it } from "vitest";
import {
	calculateAvailableSlots,
	createReservationToken,
	isValidReservationToken,
	seatsTaken,
} from "./logique/slot-utils";
import { toBookingSchedule } from "./logique/schedule";
import type { PayloadBookingAvailability, PayloadBookingReservation } from "./logique/types";
import { isOpenDay } from "../../components/reservation/lib/dates";
import { icsReservation, versUtc } from "./ics";
import { DELAI_PLACE_GARDEE_MS, euros, modePaiement, montantEnLigne } from "./paiement";
import { placeEncoreGardee } from "./data";
import { envoyerRappels } from "./plugin";
import { CODE_ANNULATION, etatAnnulation, ligneAnnulation, reglesAnnulation } from "./annulation";
import { validate, type FormValues } from "../../components/reservation/lib/validation";
import { dateIso, ecrireFermetures, ecrireHoraires, fusionnerExceptions, heure, lienCalcom, lireFermetures, lireHoraires, versDisponibilites, versExceptions } from "./saisie";

function futureDate() {
	const now = new Date();
	return new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
}

function scheduleFor(date: string): PayloadBookingAvailability[] {
	return [{ id: "1", service: "p1", weekday: String(new Date(`${date}T00:00:00.000Z`).getUTCDay()), startTime: "09:00", endTime: "10:00" }];
}

const formulaire: FormValues = {
	name: "Client",
	email: "client@example.com",
	phone: "06 12 34 56 78",
	message: "",
	consent: true,
	extra: {},
	appointmentMode: "salon",
	appointmentAddress: "",
};

describe("réservation — formulaire (projet laforge-booking)", () => {
	it("demande une adresse seulement pour un rendez-vous à domicile", () => {
		expect(validate(formulaire)).toEqual({});
		expect(validate({ ...formulaire, appointmentMode: "visio" })).toEqual({});
		expect(validate({ ...formulaire, appointmentMode: "domicile" })).toHaveProperty("appointmentAddress");
		expect(validate({ ...formulaire, appointmentMode: "domicile", appointmentAddress: "10 rue des Fleurs, 75001 Paris" })).toEqual({});
		expect(validate({ ...formulaire, appointmentMode: "" })).toHaveProperty("appointmentMode");
	});

	it("ne propose que les lieux choisis dans l'admin (aucun = pas de question)", () => {
		expect(validate({ ...formulaire, appointmentMode: "domicile", appointmentAddress: "Lyon" }, [], ["salon", "visio"])).toHaveProperty("appointmentMode");
		expect(validate({ ...formulaire, appointmentMode: "" }, [], [])).toEqual({});
	});
});

describe("réservation — créneaux (projet laforge-booking)", () => {
	it("applique les fermetures et ouvertures exceptionnelles par-dessus les horaires habituels", () => {
		// 2030-01-05 est un samedi, 2030-01-07 un lundi.
		const availability: PayloadBookingAvailability[] = [{ id: "1", service: "p1", weekday: "1", startTime: "09:00", endTime: "11:00" }];
		const exceptions = [
			{ date: "2030-01-07", type: "closed" as const, startTime: "09:00", endTime: "18:00" },
			{ date: "2030-01-05", type: "open" as const, startTime: "14:00", endTime: "16:00" },
			{ date: "2030-01-14", type: "open" as const, startTime: "20:00", endTime: "21:00" },
		];
		const slotsOn = (date: string) =>
			calculateAvailableSlots({ date, durationMinutes: 60, capacityPerSlot: 1, availability, exceptions, reservations: [], timeZone: "Europe/Paris" }).map(
				(slot) => slot.startTime,
			);

		expect(slotsOn("2030-01-07")).toEqual([]);
		expect(slotsOn("2030-01-05")).toEqual(["14:00", "15:00"]);
		expect(slotsOn("2030-01-14")).toEqual(["20:00"]);
		expect(slotsOn("2030-01-21")).toEqual(["09:00", "10:00"]);
		expect(slotsOn("2030-01-12")).toEqual([]);

		const schedule = toBookingSchedule(availability, exceptions);
		expect(schedule).toEqual({ openDays: [1], closedDates: ["2030-01-07"], openDates: ["2030-01-05"] });
		expect(isOpenDay(new Date(2030, 0, 5), schedule)).toBe(true);
		expect(isOpenDay(new Date(2030, 0, 7), schedule)).toBe(false);
		expect(isOpenDay(new Date(2030, 0, 12), schedule)).toBe(false);
	});

	it("retire les places réservées", () => {
		const date = futureDate();
		const booked: PayloadBookingReservation[] = [
			{ id: "r1", service: "p1", serviceName: "Consultation", date, startTime: "09:00", seatNumber: 1, name: "Client", email: "client@example.com", phone: "0612345678", consent: true, status: "confirmed" },
		];
		expect(
			calculateAvailableSlots({ date, durationMinutes: 30, capacityPerSlot: 1, availability: scheduleFor(date), reservations: booked, timeZone: "Europe/Paris" }),
		).toEqual([{ startTime: "09:30", remainingSeats: 1 }]);
		// Réservation annulée : la place est libre
		expect(
			calculateAvailableSlots({
				date,
				durationMinutes: 30,
				capacityPerSlot: 1,
				availability: scheduleFor(date),
				reservations: [{ ...booked[0], status: "cancelled" }],
				timeZone: "Europe/Paris",
			}),
		).toHaveLength(2);
	});

	it("masque chaque créneau chevauché par une réservation hors grille", () => {
		const date = futureDate();
		const booking: PayloadBookingReservation = {
			id: "r1", service: "p1", serviceName: "A", date, startTime: "09:15", seatNumber: 1,
			name: "Client", email: "client@example.com", phone: "0612345678", consent: true, status: "pending",
		};
		const args = { date, durationMinutes: 30, availability: scheduleFor(date), timeZone: "Europe/Paris", reservations: [booking] };
		expect(calculateAvailableSlots({ ...args, capacityPerSlot: 1 })).toEqual([]);
		expect(calculateAvailableSlots({ ...args, capacityPerSlot: 2 })).toEqual([
			{ startTime: "09:00", remainingSeats: 1 },
			{ startTime: "09:30", remainingSeats: 1 },
		]);
	});

	it("exige un jeton signé valide, et au moins 3 secondes pour remplir le formulaire", () => {
		const date = futureDate();
		const issuedAt = 10_000;
		const secret = "secret-de-test-reservation";
		const token = createReservationToken("01KABC", date, issuedAt, secret);
		expect(isValidReservationToken({ token, serviceId: "01KABC", date, secret, now: issuedAt + 2_999 })).toBe(false);
		expect(isValidReservationToken({ token, serviceId: "01KABC", date, secret, now: issuedAt + 3_000 })).toBe(true);
		expect(isValidReservationToken({ token, serviceId: "01KXYZ", date, secret, now: issuedAt + 4_000 })).toBe(false);
		expect(isValidReservationToken({ token, serviceId: "01KABC", date, secret: "autre-secret-de-test", now: issuedAt + 4_000 })).toBe(false);
		// Plus de 30 minutes : expiré
		expect(isValidReservationToken({ token, serviceId: "01KABC", date, secret, now: issuedAt + 31 * 60_000 })).toBe(false);
	});
});

describe("réservation — agenda commun et pause", () => {
	const date = futureDate();
	const rdv = (service: string, startTime: string, durationMinutes: number, plus: Partial<PayloadBookingReservation> = {}): PayloadBookingReservation => ({
		id: `${service}-${startTime}`, service, serviceName: service, date, startTime, durationMinutes, seatNumber: 1,
		name: "Client", email: "client@example.com", phone: "0612345678", consent: true, status: "pending", ...plus,
	});
	const libres = (reservations: PayloadBookingReservation[], plus: Record<string, unknown> = {}) =>
		calculateAvailableSlots({
			date, durationMinutes: 60, capacityPerSlot: 1, reservations, timeZone: "Europe/Paris",
			availability: [{ ...scheduleFor(date)[0], startTime: "09:00", endTime: "17:00" }], ...plus,
		}).map((s) => s.startTime);

	it("une autre prestation bloque le créneau, seulement si l'agenda est commun", () => {
		const reservations = [rdv("visage", "11:00", 45)];
		expect(libres(reservations, { sharedAgendaFor: "dos" })).toEqual(["09:00", "10:00", "12:00", "13:00", "14:00", "15:00", "16:00"]);
		// Rendez-vous annulé : le créneau est libre
		expect(libres([rdv("visage", "11:00", 45, { status: "cancelled" })], { sharedAgendaFor: "dos" })).toHaveLength(8);
	});
	it("garde la pause avant et après chaque rendez-vous", () => {
		// 11h-12h réservé, 1 h de pause : rien avant 10h (fin au plus tard) ni après 13h (début au plus tôt)
		expect(libres([rdv("visage", "11:00", 60)], { sharedAgendaFor: "dos", pauseMinutes: 60 })).toEqual(["09:00", "13:00", "14:00", "15:00", "16:00"]);
	});
	it("compte la durée de chaque rendez-vous, pas celle de la prestation demandée", () => {
		// 9h-10h30 réservé : 10h est pris, 11h est libre
		expect(libres([rdv("pierres", "09:00", 90)], { sharedAgendaFor: "dos" })[0]).toBe("11:00");
	});
	it("propose des départs à intervalle régulier, sans dépasser la fermeture", () => {
		const heures = libres([], { durationMinutes: 50, stepMinutes: 30, availability: [{ ...scheduleFor(date)[0], startTime: "09:30", endTime: "11:30" }] });
		expect(heures).toEqual(["09:30", "10:00", "10:30"]);
		// Avec une réservation de 10h à 10h50 et 1 h de pause : plus rien avant 11h50
		expect(libres([rdv("visage", "10:00", 50)], { durationMinutes: 50, stepMinutes: 30, pauseMinutes: 60, sharedAgendaFor: "dos" })[0]).toBe("12:00");
	});
	it("laisse les autres places d'un même cours collectif", () => {
		const reservations = [rdv("cours", "09:00", 60)];
		const args = { startTime: "09:00", durationMinutes: 60, reservations, pauseMinutes: 60 };
		expect(seatsTaken({ ...args, sharedAgendaFor: "cours" })).toEqual(new Set([1]));
		expect(seatsTaken({ ...args, sharedAgendaFor: "dos" })).toBeNull();
	});
});

describe("réservation — saisies de l'admin", () => {
	it("comprend les heures tapées à la main", () => {
		expect(heure("9h")).toBe("09:00");
		expect(heure("9h30")).toBe("09:30");
		expect(heure("09:30")).toBe("09:30");
		expect(heure(" 14 h ")).toBe("14:00");
		expect(heure("25h")).toBeNull();
		expect(heure("midi")).toBeNull();
	});

	it("comprend les dates françaises", () => {
		expect(dateIso("24/12/2026")).toBe("2026-12-24");
		expect(dateIso("1/5/27")).toBe("2027-05-01");
		expect(dateIso("2026-12-24")).toBe("2026-12-24");
		expect(dateIso("31/02/2026")).toBeNull();
	});

	it("transforme les lignes d'horaires et ignore les lignes illisibles", () => {
		expect(
			versDisponibilites("p1", [
				{ jour: "Lundi", debut: "9h", fin: "12h" },
				{ jour: "Lundi", debut: "14h", fin: "13h" },
				{ jour: "Funday", debut: "9h", fin: "12h" },
			]),
		).toEqual([{ id: "0", service: "p1", weekday: "1", startTime: "09:00", endTime: "12:00" }]);
	});

	it("les jours particuliers d'une prestation l'emportent sur ceux du site", () => {
		const site = versExceptions([{ date: "24/12/2026", type: "Fermé" }, { date: "25/12/2026", type: "Fermé" }]);
		const propres = versExceptions([{ date: "24/12/2026", type: "Ouvert (horaires ci-dessous)", debut: "9h", fin: "12h" }]);
		expect(fusionnerExceptions(propres, site)).toEqual([
			{ date: "2026-12-24", type: "open", startTime: "09:00", endTime: "12:00" },
			{ date: "2026-12-25", type: "closed" },
		]);
	});

	it("comprend le lien Cal.com saisi par le client", () => {
		const attendu = { calLink: "atelier/30min", origin: "https://app.cal.com" };
		expect(lienCalcom("https://cal.com/atelier/30min")).toEqual(attendu);
		expect(lienCalcom("https://app.cal.com/atelier/30min/")).toEqual(attendu);
		expect(lienCalcom("atelier/30min")).toEqual(attendu);
		expect(lienCalcom("https://cal.eu/atelier")).toEqual({ calLink: "atelier", origin: "https://app.cal.eu" });
		expect(lienCalcom("https://rdv.monsite.fr/atelier/30min")).toEqual({ calLink: "atelier/30min", origin: "https://rdv.monsite.fr" });
		expect(lienCalcom("http://cal.com/atelier")).toBeNull();
		expect(lienCalcom("https://cal.com/")).toBeNull();
		expect(lienCalcom("")).toBeNull();
	});

	it("lit les horaires tapés jour par jour, et les réécrit pareil", () => {
		const { lignes, erreurs } = lireHoraires({ Lundi: "9h-12h, 14h-18h", Mardi: "9h30 à 12h", Samedi: "fermé", Dimanche: "" });
		expect(erreurs).toEqual([]);
		expect(lignes).toEqual([
			{ jour: "Lundi", debut: "09:00", fin: "12:00" },
			{ jour: "Lundi", debut: "14:00", fin: "18:00" },
			{ jour: "Mardi", debut: "09:30", fin: "12:00" },
		]);
		expect(ecrireHoraires(lignes)).toMatchObject({ Lundi: "9h-12h, 14h-18h", Mardi: "9h30-12h", Samedi: "" });
		expect(lireHoraires({ Mercredi: "midi-14h" }).erreurs).toHaveLength(1);
		expect(lireHoraires({ Jeudi: "14h-12h" }).erreurs).toHaveLength(1);
	});

	it("lit les fermetures (jour, plage de dates, ouverture exceptionnelle) et les regroupe à l'affichage", () => {
		const { lignes, erreurs } = lireFermetures("25/12/2026\ndu 01/08/2027 au 03/08/2027\n27/12/2026 : 10h-16h\n31/12/2026 fermé");
		expect(erreurs).toEqual([]);
		expect(lignes).toHaveLength(6);
		expect(lignes).toContainEqual({ date: "2026-12-27", type: "Ouvert (horaires ci-dessous)", debut: "10:00", fin: "16:00" });
		expect(ecrireFermetures(lignes)).toBe("25/12/2026\n27/12/2026 : 10h-16h\n31/12/2026\ndu 01/08/2027 au 03/08/2027");
		expect(lireFermetures("Noël").erreurs).toHaveLength(1);
		expect(lireFermetures("du 10/08/2027 au 01/08/2027").erreurs).toHaveLength(1);
	});
});

describe("réservation — fichier agenda (.ics)", () => {
	it("convertit l'heure de Paris en UTC, heure d'hiver comme d'été", () => {
		expect(versUtc("2026-12-23", "14:30").toISOString()).toBe("2026-12-23T13:30:00.000Z");
		expect(versUtc("2027-07-01", "09:00").toISOString()).toBe("2027-07-01T07:00:00.000Z");
		expect(versUtc("2027-03-28", "10:00").toISOString()).toBe("2027-03-28T08:00:00.000Z"); // jour du changement d'heure
	});

	it("produit un rendez-vous lisible par les agendas", () => {
		const ics = icsReservation({
			uid: "abc@site.fr", date: "2026-12-23", heure: "14:30", duree: 60,
			titre: "Massage relaxant aux huiles — Star Beauty's Ritual", lieu: "12 rue Test, 13008 Marseille", organisateur: "Star Beauty's Ritual",
		});
		expect(ics).toContain("DTSTART:20261223T133000Z\r\n");
		expect(ics).toContain("DTEND:20261223T143000Z\r\n");
		expect(ics).toContain("LOCATION:12 rue Test\\, 13008 Marseille");
		expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
		expect(icsReservation({ uid: "x", date: "2026-12-23", heure: "10:00", duree: 30, titre: "A", organisateur: "B", annulee: true })).toContain("STATUS:CANCELLED");
		// Retour chariot seul dans un texte : pas de ligne ajoutée au fichier agenda
		const piege = icsReservation({ uid: "x", date: "2026-12-23", heure: "10:00", duree: 30, titre: "A\rATTENDEE:pirate@example.com", organisateur: "B" });
		expect(piege.split(/\r\n|\r|\n/).some((l) => l.startsWith("ATTENDEE"))).toBe(false);
	});
});

describe("réservation — paiement en ligne", () => {
	it("calcule le montant à payer (prix fixe seulement, acompte arrondi au centime)", () => {
		expect(modePaiement("Acompte")).toBe("acompte");
		expect(modePaiement("Pas de paiement en ligne")).toBe("aucun");
		expect(montantEnLigne({ mode: "complet", prixType: "Prix fixe", prix: 45 })).toBe(4500);
		expect(montantEnLigne({ mode: "acompte", prixType: "Prix fixe", prix: 45, acompte: 30 })).toBe(1350);
		expect(montantEnLigne({ mode: "acompte", prixType: "Prix fixe", prix: 39.9, acompte: 33 })).toBe(1317);
		expect(montantEnLigne({ mode: "complet", prixType: "À partir de", prix: 45 })).toBeNull();
		expect(montantEnLigne({ mode: "complet", prixType: "Gratuit", prix: 0 })).toBeNull();
		expect(montantEnLigne({ mode: "aucun", prixType: "Prix fixe", prix: 45 })).toBeNull();
		expect(montantEnLigne({ mode: "acompte", prixType: "Prix fixe", prix: 1, acompte: 10 })).toBeNull(); // moins de 0,50 €
		expect(euros(1350).replace(/\s/g, " ")).toBe("13,50 €");
	});
});

describe("place gardée pendant le paiement", () => {
	const maintenant = Date.parse("2026-12-24T10:00:00Z");
	const il = (ms: number) => new Date(maintenant - ms).toISOString();
	it("bloque la place pendant la page de paiement Stripe (30 min + marge)", async () => {
		expect(await placeEncoreGardee({ createdAt: il(60_000), stripe_session: "cs_test_1" }, maintenant)).toBe(true);
		expect(await placeEncoreGardee({ createdAt: il(DELAI_PLACE_GARDEE_MS), stripe_session: "cs_test_1" }, maintenant)).toBe(true);
	});
	it("libère la place d'une demande qui n'a jamais eu de page de paiement", async () => {
		expect(await placeEncoreGardee({ createdAt: il(DELAI_PLACE_GARDEE_MS + 1000) }, maintenant)).toBe(false);
	});
	it("garde la place si la date de création est illisible (prudence)", async () => {
		expect(await placeEncoreGardee({}, maintenant)).toBe(true);
	});
});

describe("rappel de la veille", () => {
	const maintenant = Date.parse("2026-12-28T10:00:00Z");
	/** L'API des plugins renvoie les cases à cocher en 1 / 0 */
	const envois = async (rappel_envoye: unknown, rappel: unknown = 1) => {
		const sujets: string[] = [];
		const reservation = {
			id: "r1", slug: "r1", createdAt: "2026-12-01T10:00:00Z",
			data: { statut: "Confirmée", date: "2026-12-29", heure: "09:30", nom: "Camille", email: "camille@example.com", prestation_nom: "Massage", rappel_envoye },
		};
		const ctx = {
			log: { info() {}, warn() {}, error() {} },
			site: { url: "https://exemple.fr", name: "Exemple" },
			email: { send: async (m: { subject: string }) => void sujets.push(m.subject) },
			content: {
				list: async (c: string) => ({ items: c === "reservations" ? [reservation] : c === "reglages_resa" ? [{ id: "g", data: { rappel } }] : [] }),
				get: async () => null,
				update: async () => null,
			},
		};
		await envoyerRappels(ctx as unknown as Parameters<typeof envoyerRappels>[0], maintenant);
		return sujets.length;
	};
	it("part une seule fois, et jamais si le réglage est éteint", async () => {
		expect(await envois(0)).toBe(1);
		expect(await envois(1)).toBe(0);
		expect(await envois(0, 0)).toBe(0);
	});
});

describe("annulation par le visiteur", () => {
	const regles = { active: true, delaiHeures: 24 };
	const rdv = { statut: "Confirmée", date: "2026-12-29", heure: "11:00", paye: false }; // 10h00 UTC
	const a = (iso: string) => Date.parse(iso);
	it("est possible jusqu'à 24 h avant, heure de Paris", () => {
		expect(etatAnnulation(rdv, regles, a("2026-12-28T10:00:00Z"))).toBe("possible");
		expect(etatAnnulation(rdv, regles, a("2026-12-28T10:00:01Z"))).toBe("tard");
		expect(etatAnnulation(rdv, regles, a("2026-12-29T10:00:00Z"))).toBe("passee");
		expect(etatAnnulation(rdv, { ...regles, delaiHeures: 0 }, a("2026-12-29T09:59:00Z"))).toBe("possible");
	});
	it("refuse les réservations annulées, payées en ligne, et tout si le réglage est éteint", () => {
		const avant = a("2026-12-20T10:00:00Z");
		expect(etatAnnulation({ ...rdv, statut: "Annulée" }, regles, avant)).toBe("annulee");
		expect(etatAnnulation({ ...rdv, paye: true }, regles, avant)).toBe("payee");
		expect(etatAnnulation(rdv, { ...regles, active: false }, avant)).toBe("introuvable");
	});
	it("lit les réglages : 24 h tant que rien n'est enregistré, 0 seulement s'il est choisi", () => {
		expect(reglesAnnulation({})).toEqual({ active: true, delaiHeures: 24 });
		expect(reglesAnnulation({ annulation_delai: null, annulation_en_ligne: null })).toEqual({ active: true, delaiHeures: 24 });
		expect(reglesAnnulation({ annulation_delai: 0, annulation_en_ligne: 1 })).toEqual({ active: true, delaiHeures: 0 });
		expect(reglesAnnulation({ annulation_delai: 48, annulation_en_ligne: 0 })).toEqual({ active: false, delaiHeures: 48 });
	});
	it("met le lien dans l'e-mail seulement s'il est utilisable", () => {
		const date = futureDate();
		const code = "a".repeat(32);
		const args = { code, date, heure: "11:00", paye: false, origine: "https://exemple.fr", regles };
		expect(ligneAnnulation(args)).toBe(`Annuler mon rendez-vous (jusqu'à 24 h avant) : https://exemple.fr/reservation/annulation?code=${code}`);
		expect(ligneAnnulation({ ...args, paye: true })).toBe("");
		expect(ligneAnnulation({ ...args, date: "2020-01-01" })).toBe("");
		expect(ligneAnnulation({ ...args, code: "" })).toBe("");
		expect(CODE_ANNULATION.test("court")).toBe(false);
	});
});

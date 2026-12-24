import { createHmac, timingSafeEqual } from "node:crypto";
import { openingsForDate } from "./schedule";
import type {
  PayloadBookingAvailability,
  PayloadBookingException,
  PayloadBookingReservation,
} from "./types";

export type AvailableSlot = {
  startTime: string;
  remainingSeats: number;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const TOKEN_TTL_MS = 30 * 60 * 1000;
const MIN_FORM_TIME_MS = 3 * 1000;

export function isValidISODate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function minutesOfDay(value: string): number | undefined {
  if (!TIME_PATTERN.test(value)) return undefined;
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function formatTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function nowInTimeZone(timeZone: string, now: Date): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    minutes: Number(values.hour) * 60 + Number(values.minute),
  };
}

export function isWithinBookingRange(args: {
  date: string;
  timeZone: string;
  minDelayDays: number;
  maxAdvanceDays: number;
  now?: Date;
}): boolean {
  if (!isValidISODate(args.date)) return false;
  const today = nowInTimeZone(args.timeZone, args.now ?? new Date()).date;
  const day = Date.parse(`${args.date}T00:00:00.000Z`);
  const todayTimestamp = Date.parse(`${today}T00:00:00.000Z`);
  const dayOffset = Math.round((day - todayTimestamp) / 86_400_000);
  return dayOffset >= args.minDelayDays && dayOffset <= args.maxAdvanceDays;
}

export function calculateAvailableSlots(args: {
  date: string;
  durationMinutes: number;
  capacityPerSlot: number;
  availability: PayloadBookingAvailability[];
  exceptions?: PayloadBookingException[] | null;
  reservations: PayloadBookingReservation[];
  timeZone: string;
  now?: Date;
  /** Template La Forge : un départ possible toutes les X minutes (absent ou 0 = la durée du rendez-vous) */
  stepMinutes?: number;
  /** Template La Forge : temps libre gardé entre deux rendez-vous */
  pauseMinutes?: number;
  /** Template La Forge : agenda commun, un seul rendez-vous à la fois toutes prestations confondues */
  sharedAgendaFor?: string;
}): AvailableSlot[] {
  const { date, durationMinutes, capacityPerSlot, availability, reservations, timeZone } = args;
  if (
    !isValidISODate(date) ||
    !Number.isInteger(durationMinutes) ||
    durationMinutes < 1 ||
    !Number.isInteger(capacityPerSlot) ||
    capacityPerSlot < 1
  ) {
    return [];
  }

  const openings = openingsForDate(date, availability, args.exceptions);
  if (openings.length === 0) return [];

  const nowAtSite = nowInTimeZone(timeZone, args.now ?? new Date());
  if (date < nowAtSite.date) return [];

  const booked = reservations.filter((reservation) => reservation.date === date);
  const freeSeats = (startTime: string) => {
    const seats = seatsTaken({
      startTime,
      durationMinutes,
      reservations: booked,
      pauseMinutes: args.pauseMinutes,
      sharedAgendaFor: args.sharedAgendaFor,
    });
    return seats === null ? 0 : Math.max(0, capacityPerSlot - seats.size);
  };

  const step = args.stepMinutes && args.stepMinutes > 0 ? args.stepMinutes : durationMinutes;
  const times = new Set<string>();
  for (const item of openings) {
    const start = minutesOfDay(item.startTime);
    const end = minutesOfDay(item.endTime);
    if (start === undefined || end === undefined || end <= start) continue;

    for (let cursor = start; cursor + durationMinutes <= end; cursor += step) {
      const startTime = formatTime(cursor);
      if (date === nowAtSite.date && cursor <= nowAtSite.minutes) continue;
      times.add(startTime);
    }
  }

  return [...times]
    .sort()
    .map((startTime) => ({ startTime, remainingSeats: freeSeats(startTime) }))
    .filter((slot) => slot.remainingSeats > 0);
}

/** Vérifie que tout le rendez-vous tient dans une plage ouverte, sans imposer la grille de créneaux. */
export function isWithinAvailability(args: {
  date: string;
  startTime: string;
  durationMinutes: number;
  availability: PayloadBookingAvailability[];
  exceptions?: PayloadBookingException[] | null;
  timeZone: string;
  now?: Date;
}): boolean {
  const start = minutesOfDay(args.startTime);
  if (start === undefined || !isValidISODate(args.date)) return false;

  const nowAtSite = nowInTimeZone(args.timeZone, args.now ?? new Date());
  if (
    args.date < nowAtSite.date ||
    (args.date === nowAtSite.date && start <= nowAtSite.minutes)
  ) {
    return false;
  }

  return openingsForDate(args.date, args.availability, args.exceptions).some((item) => {
    const open = minutesOfDay(item.startTime);
    const close = minutesOfDay(item.endTime);
    return (
      open !== undefined &&
      close !== undefined &&
      start >= open &&
      start + args.durationMinutes <= close
    );
  });
}

/** Deux rendez-vous se gênent-ils ? (chacun sa durée, avec une pause à respecter entre les deux) */
export function appointmentsOverlap(
  firstStart: string,
  secondStart: string,
  firstDuration: number,
  secondDuration = firstDuration,
  pauseMinutes = 0,
): boolean {
  const first = minutesOfDay(firstStart);
  const second = minutesOfDay(secondStart);
  if (first === undefined || second === undefined) return firstStart === secondStart;
  return (
    first < second + secondDuration + pauseMinutes &&
    second < first + firstDuration + pauseMinutes
  );
}

/**
 * Places déjà prises pour un rendez-vous à cette heure ; null = créneau bloqué.
 * Une réservation hors grille occupe sa place sur tous les créneaux qu’elle chevauche.
 * Agenda commun (sharedAgendaFor = prestation demandée) : tout autre rendez-vous qui chevauche bloque
 * le créneau, quelle que soit sa prestation. Seule exception : le même cours collectif, à la même heure.
 */
export function seatsTaken(args: {
  startTime: string;
  durationMinutes: number;
  reservations: PayloadBookingReservation[];
  pauseMinutes?: number;
  sharedAgendaFor?: string;
}): Set<number> | null {
  const seats = new Set<number>();
  for (const reservation of args.reservations) {
    if (reservation.status === "cancelled") continue;
    if (
      !appointmentsOverlap(
        reservation.startTime,
        args.startTime,
        reservation.durationMinutes || args.durationMinutes,
        args.durationMinutes,
        args.pauseMinutes,
      )
    ) {
      continue;
    }
    if (args.sharedAgendaFor !== undefined) {
      const sameSession =
        reservation.service === args.sharedAgendaFor && reservation.startTime === args.startTime;
      if (!sameSession || !reservation.seatNumber) return null;
    }
    if (reservation.seatNumber) seats.add(reservation.seatNumber);
  }
  return seats;
}

export function createReservationToken(
  serviceId: string,
  date: string,
  issuedAt: number,
  secret: string,
): string {
  const payload = Buffer.from(`${serviceId}:${date}:${issuedAt}`).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function isValidReservationToken(args: {
  token: string;
  serviceId: string;
  date: string;
  secret: string;
  now?: number;
}): boolean {
  if (!args.secret) return false;
  const [payload, signature, extra] = args.token.split(".");
  if (!payload || !signature || extra) return false;

  const expected = createHmac("sha256", args.secret).update(payload).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, "base64url");
  } catch {
    return false;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;

  let decoded: string;
  try {
    decoded = Buffer.from(payload, "base64url").toString("utf8");
  } catch {
    return false;
  }
  const [tokenServiceId, tokenDate, issuedAt, extraValue] = decoded.split(":");
  if (
    extraValue ||
    tokenServiceId !== args.serviceId ||
    tokenDate !== args.date ||
    !/^\d+$/.test(issuedAt ?? "")
  ) {
    return false;
  }

  const age = (args.now ?? Date.now()) - Number(issuedAt);
  return age >= MIN_FORM_TIME_MS && age <= TOKEN_TTL_MS;
}

import type { ExtraField } from "../types";

export type AppointmentMode = "salon" | "domicile" | "visio";

export type FormValues = {
  name: string;
  email: string;
  phone: string;
  message: string;
  consent: boolean;
  extra: Record<string, string>;
  appointmentMode: AppointmentMode | "";
  appointmentAddress: string;
};

export type Errors = Record<string, string>;

export type AppointmentErrors = Partial<
  Pick<Errors, "appointmentMode" | "appointmentAddress">
>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// 06 12 34 56 78 · 0612345678 · +33 6 12 34 56 78
const PHONE_FR = /^(?:(?:\+|00)33|0)\s?[1-9](?:[\s.-]?\d{2}){4}$/;
/** Template La Forge : numéro étranger au format international (+44 20 7946 0958), 8 à 15 chiffres */
const PHONE_INTL = /^(?:\+|00)[1-9][\d\s.-]{6,20}$/;
const phoneValide = (p: string) => PHONE_FR.test(p) || (PHONE_INTL.test(p) && p.replace(/\D/g, "").replace(/^00/, "").length >= 8 && p.replace(/\D/g, "").replace(/^00/, "").length <= 15);

/** Tous les lieux de rendez-vous possibles (réglage « Lieux proposés » de l'admin) */
export const APPOINTMENT_MODES: AppointmentMode[] = ["salon", "domicile", "visio"];

export const APPOINTMENT_MODE_LABELS: Record<AppointmentMode, string> = {
  salon: "Sur place",
  domicile: "À domicile",
  visio: "En visio",
};

export function isAppointmentMode(value: unknown): value is AppointmentMode {
  return value === "salon" || value === "domicile" || value === "visio";
}

export function validateAppointmentDetails(
  mode: FormValues["appointmentMode"],
  address: string,
  modes: AppointmentMode[] = APPOINTMENT_MODES,
): AppointmentErrors {
  const errors: AppointmentErrors = {};
  // Aucun lieu proposé : pas de question sur le lieu
  if (modes.length === 0) return errors;
  if (!isAppointmentMode(mode) || !modes.includes(mode))
    errors.appointmentMode = "Veuillez choisir un mode de rendez-vous.";
  if (mode === "domicile" && !address.trim())
    errors.appointmentAddress = "Veuillez saisir l’adresse du rendez-vous.";
  return errors;
}

export function validate(
  v: FormValues,
  extraFields: ExtraField[] = [],
  modes: AppointmentMode[] = APPOINTMENT_MODES,
): Errors {
  const e: Errors = {};
  if (v.name.trim().length < 2) e.name = "Veuillez saisir votre nom.";
  if (!EMAIL.test(v.email.trim())) e.email = "Adresse e-mail invalide.";
  if (!phoneValide(v.phone.trim()))
    e.phone = "Numéro invalide (exemple : 06 12 34 56 78).";
  Object.assign(e, validateAppointmentDetails(v.appointmentMode, v.appointmentAddress, modes));
  for (const f of extraFields) {
    if (f.required && !String(v.extra[f.name] ?? "").trim())
      e[`extra.${f.name}`] = "Ce champ est obligatoire.";
  }
  if (!v.consent) e.consent = "Vous devez accepter pour continuer.";
  return e;
}
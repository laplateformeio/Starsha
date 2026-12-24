"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { ExtraField } from "../types";
import { APPOINTMENT_MODES, validate, type AppointmentMode, type Errors, type FormValues } from "../lib/validation";
import AppointmentModeFields from "./AppointmentModeFields";
import { useTr } from "../lib/textes";

const MIN_FILL_MS = 3000;

type FieldProps = {
  name: string;
  label: string;
  value: string;
  error?: string;
  required?: boolean;
  type?: string;
  multiline?: boolean;
  autoComplete?: string;
  inputMode?: "text" | "tel" | "email" | "numeric";
  placeholder?: string;
  onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
};

function Field({
  name, label, value, error, required, type = "text",
  multiline, autoComplete, inputMode, placeholder, onChange,
}: FieldProps) {
  const tr = useTr();
  const id = `booking-${name.replace(/\./g, "-")}`;
  const errId = error ? `${id}-error` : undefined;
  const common = {
    id, name, value, onChange, required,
    autoComplete,
    placeholder,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": errId,
    className: "booking__input",
  } as const;

  return (
    <div className="booking__field">
      <label htmlFor={id} className="booking__label">
        {label}
        {required ? (
          <span aria-hidden="true"> *</span>
        ) : (
          <span className="booking__opt"> {tr("(facultatif)")}</span>
        )}
      </label>
      {multiline ? (
        <textarea rows={4} {...common} />
      ) : (
        <input type={type} inputMode={inputMode} {...common} />
      )}
      {error && (
        <p id={errId} className="booking__error">
          <span aria-hidden="true">⚠ </span>
          {tr(error)}
        </p>
      )}
    </div>
  );
}

type Props = {
  extraFields: ExtraField[];
  /** Lieux de rendez-vous proposés (défaut : les trois) */
  appointmentModes?: AppointmentMode[];
  privacyUrl: string;
  sending: boolean;
  submitLabel: string;
  /** Prénom et nom dans deux champs (réglage du template La Forge) */
  splitName?: boolean;
  /** Libellé et texte d'aide du champ message (réglages) */
  messageLabel?: string;
  messagePlaceholder?: string;
  onBack: () => void;
  onSubmit: (values: FormValues, meta: { spam: boolean }) => void;
};

export default function DetailsStep({
  extraFields, appointmentModes = APPOINTMENT_MODES, privacyUrl, sending, submitLabel,
  splitName = false, messageLabel, messagePlaceholder, onBack, onSubmit,
}: Props) {
  const tr = useTr();
  const [identite, setIdentite] = useState({ prenom: "", nom: "" });
  const [values, setValues] = useState<FormValues>({
    name: "",
    email: "",
    phone: "",
    message: "",
    consent: false,
    extra: {},
    // Un seul lieu proposé : choisi d'office
    appointmentMode: appointmentModes.length === 1 ? appointmentModes[0] : "",
    appointmentAddress: "",
  });
  const [errors, setErrors] = useState<Errors>({});
  // Template La Forge : l'erreur d'un champ disparaît dès qu'on le corrige
  const effacer = (k: string) =>
    setErrors((e) => {
      if (!e[k]) return e;
      const { [k]: _, ...reste } = e;
      return reste;
    });
  const [tooFast, setTooFast] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const honeypot = useRef<HTMLInputElement>(null);
  const startedAt = useRef(0);

  useEffect(() => {
    startedAt.current = Date.now();
  }, []);

  const set =
    (k: "name" | "email" | "phone" | "message") =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setValues((v) => ({ ...v, [k]: e.target.value }));
      effacer(k);
    };

  function handle(e: FormEvent) {
    e.preventDefault();
    setTooFast(false);

    const complet: FormValues = splitName
      ? { ...values, name: `${identite.prenom.trim()} ${identite.nom.trim()}`.trim() }
      : values;
    const autres: Errors = validate(complet, extraFields, appointmentModes);
    // Prénom et nom séparés : leurs erreurs d'abord (ordre des champs), à la place de celle du nom complet
    const errsFinales: Errors = {};
    if (splitName) {
      delete autres.name;
      if (!identite.prenom.trim()) errsFinales.prenom = "Indiquez votre prénom.";
      if (!identite.nom.trim()) errsFinales.nom = "Indiquez votre nom.";
    }
    Object.assign(errsFinales, autres);
    setErrors(errsFinales);
    const first = Object.keys(errsFinales)[0];
    if (first) {
      formRef.current
        ?.querySelector<HTMLElement>(`[name="${first === "consent" ? "consent" : first}"]`)
        ?.focus();
      return;
    }

    // Champ piège rempli : on ne transmet rien (un robot ne doit rien apprendre)
    if (honeypot.current?.value) {
      onSubmit(complet, { spam: true });
      return;
    }

    // Formulaire rempli en moins de 3 secondes : refusé
    if (Date.now() - startedAt.current < MIN_FILL_MS) {
      setTooFast(true);
      return;
    }

    onSubmit(complet, { spam: false });
  }

  return (
    <form ref={formRef} onSubmit={handle} noValidate>
      {splitName ? (
        <div className="booking__row">
          <Field name="prenom" label={tr("Prénom")} required autoComplete="given-name"
                 value={identite.prenom} error={errors.prenom}
                 onChange={(e) => { setIdentite((v) => ({ ...v, prenom: e.target.value })); effacer("prenom"); }} />
          <Field name="nom" label={tr("Nom")} required autoComplete="family-name"
                 value={identite.nom} error={errors.nom}
                 onChange={(e) => { setIdentite((v) => ({ ...v, nom: e.target.value })); effacer("nom"); }} />
        </div>
      ) : (
        <Field name="name" label={tr("Nom et prénom")} required autoComplete="name"
               value={values.name} error={errors.name} onChange={set("name")} />
      )}
      <Field name="email" label={tr("E-mail")} required type="email" inputMode="email"
             autoComplete="email" value={values.email} error={errors.email}
             onChange={set("email")} />
      <Field name="phone" label={tr("Téléphone")} required type="tel" inputMode="tel"
             autoComplete="tel" value={values.phone} error={errors.phone}
             onChange={set("phone")} />

      <AppointmentModeFields
        modes={appointmentModes}
        mode={values.appointmentMode}
        address={values.appointmentAddress}
        errors={{
          appointmentMode: errors.appointmentMode,
          appointmentAddress: errors.appointmentAddress,
        }}
        onModeChange={(mode) =>
          setValues((v) => ({
            ...v,
            appointmentMode: mode,
            appointmentAddress: mode === "domicile" ? v.appointmentAddress : "",
          }))
        }
        onAddressChange={(appointmentAddress) =>
          setValues((v) => ({ ...v, appointmentAddress }))
        }
      />

      {extraFields.map((f) => (
        <Field
          key={f.name}
          name={`extra.${f.name}`}
          label={f.label}
          required={f.required}
          multiline={f.type === "textarea"}
          type={f.type === "number" ? "number" : "text"}
          inputMode={f.type === "number" ? "numeric" : "text"}
          value={values.extra[f.name] ?? ""}
          error={errors[`extra.${f.name}`]}
          onChange={(e) =>
            setValues((v) => ({ ...v, extra: { ...v.extra, [f.name]: e.target.value } }))
          }
        />
      ))}

      <Field name="message" label={messageLabel || tr("Message")} multiline value={values.message}
             placeholder={messagePlaceholder} onChange={set("message")} />

      {/* Champ piège : invisible, hors tabulation, ignoré des lecteurs d'écran */}
      <div className="booking__hp" aria-hidden="true">
        <label>
          {tr("Ne pas remplir")}
          <input ref={honeypot} type="text" name="company_website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <div className="booking__field">
        <div className="booking__consent">
          <input
            type="checkbox"
            id="booking-consent"
            name="consent"
            checked={values.consent}
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? "booking-consent-error" : undefined}
            onChange={(e) => { setValues((v) => ({ ...v, consent: e.target.checked })); effacer("consent"); }}
          />
          <label htmlFor="booking-consent">
            {tr("J’accepte que mes données soient utilisées pour traiter ma demande.")}{" "}
            <a href={privacyUrl} target="_blank" rel="noopener noreferrer">
              {tr("Politique de confidentialité")}
            </a>
          </label>
        </div>
        {errors.consent && (
          <p id="booking-consent-error" className="booking__error">
            <span aria-hidden="true">⚠ </span>
            {tr(errors.consent)}
          </p>
        )}
      </div>

      {tooFast && (
        <p role="alert" className="booking__error">
          <span aria-hidden="true">⚠ </span>
          {tr("Merci de patienter quelques secondes avant d’envoyer le formulaire.")}
        </p>
      )}

      <div className="booking__actions">
        <button type="button" className="booking__btn booking__btn--ghost" onClick={onBack}>
          ← {tr("Retour")}
        </button>
        <button type="submit" className="booking__btn" disabled={sending}>
          {sending && <span className="booking__spinner" aria-hidden="true" />}
          {sending ? tr("Envoi en cours…") : submitLabel}
        </button>
      </div>
    </form>
  );
}
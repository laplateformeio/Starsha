"use client";

import type { AppointmentErrors, AppointmentMode } from "../lib/validation";
import { APPOINTMENT_MODE_LABELS, APPOINTMENT_MODES, isAppointmentMode } from "../lib/validation";
import { useTr } from "../lib/textes";

type Props = {
  /** Lieux proposés : un seul = pas de liste (choisi d'office), aucun = rien n'est demandé */
  modes?: AppointmentMode[];
  mode: AppointmentMode | "";
  address: string;
  errors: AppointmentErrors;
  onModeChange: (mode: AppointmentMode | "") => void;
  onAddressChange: (address: string) => void;
};

export default function AppointmentModeFields({
  modes = APPOINTMENT_MODES,
  mode,
  address,
  errors,
  onModeChange,
  onAddressChange,
}: Props) {
  const tr = useTr();
  return (
    <>
      {modes.length > 1 && (
      <div className="booking__field">
        <label htmlFor="booking-appointmentMode" className="booking__label">
          {tr("Mode de rendez-vous")} <span aria-hidden="true"> *</span>
        </label>
        <select
          id="booking-appointmentMode"
          name="appointmentMode"
          className="booking__input"
          value={mode}
          required
          aria-invalid={errors.appointmentMode ? true : undefined}
          aria-describedby={
            errors.appointmentMode ? "booking-appointmentMode-error" : undefined
          }
          onChange={(event) => {
            const nextMode = event.target.value;
            if (nextMode === "" || isAppointmentMode(nextMode)) {
              onModeChange(nextMode);
            }
          }}
        >
          <option value="">{tr("Choisir un mode de rendez-vous")}</option>
          {modes.map((item) => (
            <option key={item} value={item}>{tr(APPOINTMENT_MODE_LABELS[item])}</option>
          ))}
        </select>
        {errors.appointmentMode && (
          <p id="booking-appointmentMode-error" className="booking__error">
            <span aria-hidden="true">⚠ </span>
            {tr(errors.appointmentMode)}
          </p>
        )}
      </div>
      )}

      {mode === "domicile" && (
        <div className="booking__field">
          <label htmlFor="booking-appointmentAddress" className="booking__label">
            {tr("Adresse du rendez-vous")} <span aria-hidden="true"> *</span>
          </label>
          <textarea
            id="booking-appointmentAddress"
            name="appointmentAddress"
            className="booking__input"
            rows={4}
            value={address}
            required
            autoComplete="street-address"
            aria-invalid={errors.appointmentAddress ? true : undefined}
            aria-describedby={
              errors.appointmentAddress ? "booking-appointmentAddress-error" : undefined
            }
            onChange={(event) => onAddressChange(event.target.value)}
          />
          {errors.appointmentAddress && (
            <p id="booking-appointmentAddress-error" className="booking__error">
              <span aria-hidden="true">⚠ </span>
              {tr(errors.appointmentAddress)}
            </p>
          )}
        </div>
      )}
    </>
  );
}

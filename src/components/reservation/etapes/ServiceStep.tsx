import type { BookingService } from "../types";
import { useTr } from "../lib/textes";

type Props = {
  services: BookingService[];
  value: string;
  onChange: (id: string) => void;
};

export default function ServiceStep({ services, value, onChange }: Props) {
  const tr = useTr();
  return (
    <fieldset className="booking__fieldset">
      <legend className="booking__sr">{tr("Prestation")}</legend>
      {services.map((s) => {
        const meta = [s.duration ? `${s.duration} min` : "", s.price ?? ""]
          .filter(Boolean)
          .join(" • ");
        return (
          <label key={s.id} className="booking__choice" data-checked={value === s.id}>
            <input
              type="radio"
              name="booking-service"
              value={s.id}
              checked={value === s.id}
              onChange={() => onChange(s.id)}
            />
            {s.image && <img className="booking__thumb" src={s.image} alt="" width={56} height={56} loading="lazy" decoding="async" />}
            <span className="booking__choice-text">
              <span className="booking__choice-label">{s.label}</span>
              {s.tagline && <span className="booking__choice-tagline">{s.tagline}</span>}
              {s.description && <span className="booking__choice-desc">{s.description}</span>}
            </span>
            {meta && <span className="booking__pill">{meta}</span>}
          </label>
        );
      })}
    </fieldset>
  );
}
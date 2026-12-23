"use client";

import { DayPicker, type Matcher } from "react-day-picker";
import { enGB, fr } from "react-day-picker/locale";
import "react-day-picker/style.css";
import { useTr } from "../lib/textes";

type Props = {
  date?: Date;
  slot: string;
  slots: string[];
  slotsMessage?: string;
  disabled: Matcher[];
  startMonth: Date;
  endMonth?: Date;
  onDate: (d?: Date) => void;
  onSlot: (s: string) => void;
};

export default function DateStep({
  date, slot, slots, slotsMessage, disabled, startMonth, endMonth, onDate, onSlot,
}: Props) {
  const tr = useTr();
  return (
    <>
      <DayPicker
        mode="single"
        locale={tr.locale.startsWith("fr") ? fr : enGB}
        weekStartsOn={1}
        selected={date}
        onSelect={onDate}
        disabled={disabled}
        startMonth={startMonth}
        endMonth={endMonth}
        defaultMonth={date ?? startMonth}
      />
      <p className="booking__hint">{tr("Les jours fermés ou hors délai ne sont pas sélectionnables.")}</p>

      <div aria-live="polite">
        {date && (
          <fieldset className="booking__fieldset">
            <legend className="booking__label">{tr("Créneau souhaité")}</legend>
            {slotsMessage && <p className="booking__hint">{tr(slotsMessage)}</p>}
            <div className="booking__slots">
              {slots.map((s) => (
                <label key={s} className="booking__chip" data-checked={slot === s}>
                  <input
                    type="radio"
                    name="booking-slot"
                    value={s}
                    checked={slot === s}
                    onChange={() => onSlot(s)}
                  />
                  {s}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </div>
    </>
  );
}
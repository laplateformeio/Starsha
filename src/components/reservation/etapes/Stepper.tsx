import { useTr } from "../lib/textes";
type Props = { steps: string[]; current: number };

export default function Stepper({ steps, current }: Props) {
  const tr = useTr();
  return (
    <ol className="booking__steps" aria-label={tr("Progression")}>
      {steps.map((label, i) => (
        <li
          key={label}
          className="booking__step"
          data-state={i < current ? "done" : i === current ? "current" : "todo"}
          aria-current={i === current ? "step" : undefined}
        >
          <span className="booking__step-dot" aria-hidden="true">
            {i < current ? "✓" : i + 1}
          </span>
          <span className="booking__step-label">{label}</span>
        </li>
      ))}
    </ol>
  );
}
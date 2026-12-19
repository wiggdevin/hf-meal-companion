"use client";

type StepperProps = {
  label: string; value: number; step: number; unit?: string;
  onChange: (next: number) => void; disabled?: boolean; helperText?: string;
};

const BTN = "flex items-center justify-center disabled:opacity-40 rounded-full text-graphite text-subheading font-normal";
const BTN_STYLE: React.CSSProperties = { width: 44, height: 44 };

export default function Stepper({ label, value, step, unit, onChange, disabled = false, helperText }: StepperProps) {
  const display = unit ? `${value.toLocaleString("en-US")} ${unit}` : value.toLocaleString("en-US");
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="min-w-0 break-words text-body font-medium text-charcoal">{label}</span>
        <div className="pill ml-auto inline-flex shrink-0"><div className="pill-in flex items-center">
          <button type="button" aria-label={`Decrease ${label}`} disabled={disabled} onClick={() => onChange(value - step)} className={BTN} style={BTN_STYLE}>−</button>
          <span aria-live="polite" className="text-center tabular-nums text-caption font-normal text-charcoal" style={{ minWidth: 76 }}>{display}</span>
          <button type="button" aria-label={`Increase ${label}`} disabled={disabled} onClick={() => onChange(value + step)} className={BTN} style={BTN_STYLE}>+</button>
        </div></div>
      </div>
      {helperText && <p className="mt-1 text-tiny font-normal text-muted">{helperText}</p>}
    </div>
  );
}

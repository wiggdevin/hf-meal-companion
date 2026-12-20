"use client";

import { useRef, useState, type ReactNode } from "react";
import { blurOnEnter, NUMBER_FIELDS, SAVE_ERROR, useBodyProfileFields, type DraftKey, type Drafts } from "@/lib/body-profile-fields";
import HeightField from "@/components/HeightField";
import GlassSelect from "@/components/ui/GlassSelect";
import { publishBodyProfile } from "@/lib/body-profile-client";
import { persistProfilePatch, type ProfilePatch } from "@/components/settings/use-settings-controller";
import { loadStore } from "@/lib/store";
import type { HeightUnit } from "@/lib/units/height";

const FIELD_LABEL = "text-caption font-medium text-charcoal", LABEL = "text-tiny font-normal leading-normal text-muted";
const INPUT = "well min-h-11 w-full min-w-0 bg-transparent px-3 text-body text-charcoal tabular-nums outline-none placeholder:text-muted";
const ALERT = "text-tiny font-normal text-alert";

export function BodyProfileFieldsView({
  drafts, draftErrors, error, onEdit, onCommit, onSex, onRetry, onFocus, intro,
  heightUnit = "ft_in", onHeightChange, onHeightUnitChange = () => {},
}: {
  drafts: Drafts; heightUnit?: HeightUnit; draftErrors?: Partial<Record<DraftKey, string>>; error: string | null;
  onEdit: (key: DraftKey, raw: string) => void; onHeightChange?: (cm: number | null) => void;
  onHeightUnitChange?: (unit: HeightUnit) => void; onCommit: (key: DraftKey) => void;
  onSex: (raw: string) => void; onRetry: () => void; onFocus?: (key: DraftKey) => void; intro?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      {intro ?? <p className={`m-0 ${LABEL}`}>These feed formula and activity estimates. Targets change only through the weekly proposal. These estimates are not medical advice; review health decisions with your clinician.</p>}
      <HeightField valueCm={drafts.heightCm.trim() === "" ? null : Number(drafts.heightCm)} unit={heightUnit}
        onChange={(cm) => (onHeightChange ? onHeightChange(cm) : onEdit("heightCm", cm === null ? "" : String(cm)))} onUnitChange={onHeightUnitChange} />
      <div className="grid grid-cols-2 gap-3">
        {NUMBER_FIELDS.filter((f) => f.key !== "heightCm").map((f) => {
          const err = draftErrors?.[f.key], errorId = `body-profile-${f.key}-error`;
          return <div key={f.key} className="flex min-w-0 flex-col gap-1.5">
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className={FIELD_LABEL}>{f.unit === "" ? f.label : `${f.label} (${f.unit})`}</span>
              <input type="text" inputMode={f.integer ? "numeric" : "decimal"} aria-label={f.label}
                aria-invalid={err ? true : undefined} aria-describedby={err ? errorId : undefined} min={f.min} max={f.max}
                value={drafts[f.key]} className={INPUT} placeholder={f.key === "birthYear" ? "Year" : "%"}
                onChange={(e) => onEdit(f.key, e.target.value)} onBlur={() => onCommit(f.key)}
                onFocus={() => onFocus?.(f.key)} onKeyDown={(e) => blurOnEnter(e.key, () => e.currentTarget.blur())} />
            </label>
            {err && <p id={errorId} role="alert" className={`m-0 ${ALERT}`}>{err}</p>}
          </div>;
        })}
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="flex flex-col gap-1.5"><span className={FIELD_LABEL}>Sex used in formula</span>
          <GlassSelect aria-label="Sex used in formula" aria-describedby="sex-formula-help" className={INPUT} value={drafts.sex} onChange={onSex}
            options={[{ value: "", label: "Not set" }, { value: "female", label: "Female" }, { value: "male", label: "Male" }, { value: "unspecified", label: "Prefer not to say" }]} />
        </label>
        <p id="sex-formula-help" className={`m-0 ${LABEL}`}>This is a physiological formula input, not your gender identity.</p>
      </div>
      {error && <p role="alert" className={`m-0 flex min-h-11 items-center justify-between gap-3 ${ALERT}`}>
        {error}<button type="button" onClick={onRetry} className="tap min-h-11 shrink-0 px-3 text-tiny font-normal text-charcoal">Try again</button>
      </p>}
    </div>
  );
}

export default function BodyProfileFields() {
  const { drafts, draftErrors, error, onEdit, onCommit, onSex, onFocus, onRetry } = useBodyProfileFields();
  const [heightUnit, setHeightUnit] = useState<HeightUnit>(() => loadStore().settings.heightUnit ?? "ft_in");
  const [failed, setFailed] = useState<ProfilePatch>({});
  const writes = useRef(Promise.resolve());
  const savePatch = (patch: ProfilePatch) => {
    setFailed((cur) => { const n = { ...cur }; for (const k of Object.keys(patch) as (keyof ProfilePatch)[]) delete n[k]; return n; });
    const attempt = writes.current.then(() => persistProfilePatch(loadStore(), patch));
    writes.current = attempt.then(() => undefined, () => undefined);
    void attempt.then(() => { if (Object.hasOwn(patch, "heightCm")) publishBodyProfile(); }, () => setFailed((cur) => ({ ...cur, ...patch })));
  };
  const saveFailed = Object.keys(failed).length > 0;
  return <BodyProfileFieldsView drafts={drafts} draftErrors={draftErrors} error={saveFailed ? SAVE_ERROR : error}
    heightUnit={heightUnit} onHeightUnitChange={(u) => { setHeightUnit(u); savePatch({ heightUnit: u }); }}
    onHeightChange={(heightCm) => savePatch({ heightCm })} onEdit={onEdit} onCommit={onCommit} onSex={onSex}
    onFocus={onFocus} onRetry={saveFailed ? () => savePatch(failed) : onRetry} />;
}

"use client";

import { useState, type FormEvent } from "react";
import Sheet from "@/components/Sheet";
import {
  OPT_IN_CONSENT_COPY, OPT_IN_RULES_LINE, OptInIdentityFields, TribeChips,
  useOptInForm, type OptInFormProps,
} from "@/components/social/CommunityOptInCard";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";

const STEP_SUBTITLES = {
  1: "Step 1 of 3 · 18+ eligibility",
  2: "Step 2 of 3 · Your community profile",
  3: "Step 3 of 3 · Pick your tribe & join",
} as const;

export default function OptInSheet(props: OptInFormProps & { onClose: () => void }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const f = useOptInForm(props, props.onClose);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (f.busy) return;
    if (step === 1) { f.setError(null); if (f.checkDob()) setStep(2); return; }
    if (step === 2) { f.setError(null); if (f.checkIdentity()) setStep(3); return; }
    void f.submit((stage) => {
      if (stage === "dob" && !f.vals.birthDate) setStep(1);
      else if (stage === "identity") setStep(2);
    });
  }

  return (
    <Sheet title="Join JADOS Community" subtitle={STEP_SUBTITLES[step]} onClose={props.onClose}>
      <div className="flex flex-col gap-4">
        <div className="step-bar" aria-hidden="true">
          {([1, 2, 3] as const).map((i) => <span key={i} data-state={i < step ? "done" : i === step ? "active" : "pending"} />)}
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {f.error && <Notice tone="error" title={f.error} />}
          {step === 1 && (
            <div className="flex flex-col gap-3">
              <p className="m-0 text-caption text-graphite">{OPT_IN_RULES_LINE}</p>
              <Field
                id="social-dob" label="Date of birth (18+ check)" type="date"
                value={f.vals.birthDate} onChange={(e) => f.set("birthDate", e.target.value)}
              />
            </div>
          )}
          {step === 2 && <OptInIdentityFields vals={f.vals} set={f.set} />}
          {step === 3 && (
            <div className="flex flex-col gap-3">
              <TribeChips value={props.tribe} onChange={props.onTribeChange} label="Choose your JADOS Tribe" ariaLabel="Opt-in Tribe" />
              <p className="m-0 text-caption text-graphite">{OPT_IN_CONSENT_COPY}</p>
            </div>
          )}
          <div className="flex items-center gap-2 pt-1">
            {step > 1 && (
              <Button type="button" variant="secondary" size="md" onClick={() => { f.setError(null); setStep(step === 3 ? 2 : 1); }}>
                Back
              </Button>
            )}
            <Button
              type="submit" variant="primary" size="md" block
              disabled={step === 3 && f.busy} status={step === 3 && f.busy ? "pending" : "idle"}
            >
              {step < 3 ? "Continue" : "Join JADOS Community"}
            </Button>
          </div>
        </form>
      </div>
    </Sheet>
  );
}

"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import DietaryProfilePicker from "./DietaryProfilePicker";

export type AllergySafetyAnswer = "none" | "rule" | "clinician";

/** Tap-only safety gate rendered before any food UI; opening the editor never unlocks foods alone. */
export default function AllergyConditionGate({ onConfirmNone, onAddRule, onRulesConfirmed, answer }: {
  onConfirmNone: () => void; onAddRule: () => void; onRulesConfirmed: () => void; answer?: AllergySafetyAnswer | null;
}) {
  const [mode, setMode] = useState<"closed" | "rule" | "clinician">("closed");
  return (
    <div className="flex flex-col gap-4" data-testid="allergy-condition-gate">
      <p className="m-0 text-body text-charcoal">Anything you must never eat, or anything a clinician&rsquo;s told you to follow?</p>
      <Button size="lg" block variant="primary" aria-pressed={answer === "none"} onClick={onConfirmNone}>No, nothing</Button>
      <div className="flex gap-2">
        <Button size="sm" variant="tertiary" aria-expanded={mode === "rule"}
          onClick={() => { setMode((c) => (c === "rule" ? "closed" : "rule")); onAddRule(); }}>Allergy or rule</Button>
        <Button size="sm" variant="tertiary" aria-expanded={mode === "clinician"}
          onClick={() => setMode((c) => (c === "clinician" ? "closed" : "clinician"))}>Clinician guidance</Button>
      </div>
      {(mode === "rule" || mode === "clinician") && <div className="matte-reset surface flex-col p-4"><DietaryProfilePicker /></div>}
      {mode !== "closed" && <Button size="sm" variant="secondary" onClick={onRulesConfirmed}>I&rsquo;m done — continue</Button>}
    </div>
  );
}

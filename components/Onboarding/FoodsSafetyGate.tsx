"use client";

import type { ReactNode } from "react";
import AllergyConditionGate, { type AllergySafetyAnswer } from "./AllergyConditionGate";

export default function FoodsSafetyGate({ confirmed, answer, onConfirmNone, onAddRule, onRulesConfirmed, children }: {
  confirmed: boolean; answer?: AllergySafetyAnswer | null;
  onConfirmNone: () => void; onAddRule: () => void; onRulesConfirmed: () => void; children: ReactNode;
}) {
  return confirmed ? <>{children}</>
    : <AllergyConditionGate onConfirmNone={onConfirmNone} onAddRule={onAddRule} onRulesConfirmed={onRulesConfirmed} answer={answer} />;
}

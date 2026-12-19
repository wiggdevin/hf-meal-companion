"use client";

import { useState, type FormEvent } from "react";
import {
  isSocialRevocationError, localIsoDate, saveSocialProfile, socialErrMsg, type SocialMeResponse,
} from "@/components/social/social-client";
import { clearStashedTribePreference } from "@/components/social/tribe-preference";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { isVerifiedAdult } from "@/lib/social/adult";
import type { Tribe } from "@/lib/social/types";

export const OPT_IN_RULES_LINE = "18+ only · Food, Fitness & Health · Swimwear OK · Zero Shaming (4.5+ JADOS Spectrum)";
export const OPT_IN_CONSENT_COPY =
  "Every post, comment, and DM stays inside food, fitness, and health on a supportive 4.5+ JADOS Spectrum. "
  + "Meal Companion remains private whether you join or not.";

export type OptInValues = { birthDate: string; handle: string; displayName: string; city: string };
export type OptInFormProps = {
  tribe: Tribe; onTribeChange: (next: Tribe) => void; getSessionEpoch: () => number;
  onMinorLocked: () => void; onClearAccessError: () => void;
  onJoined: (data: SocialMeResponse) => void;
  onRefetchAccount: (account: AccountHandle | null) => Promise<void>;
};

export function TribeChips({
  value, onChange, ariaLabel, label, sweetLabel = "Just A Dash Of Sugar", saltyLabel = "Just A Dash Of Salt",
}: {
  value: Tribe; onChange: (next: Tribe) => void; ariaLabel: string;
  label?: string; sweetLabel?: string; saltyLabel?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      {label && <span className="text-caption text-muted">{label}</span>}
      <div role="group" aria-label={ariaLabel} className="pill-in flex gap-1.5 rounded-full p-1">
        <Chip selected={value === "sweet"} onClick={() => onChange("sweet")}>{sweetLabel}</Chip>
        <Chip selected={value === "salty"} onClick={() => onChange("salty")}>{saltyLabel}</Chip>
      </div>
    </div>
  );
}

export function OptInIdentityFields({
  vals, set,
}: { vals: OptInValues; set: (k: keyof OptInValues, v: string) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <Field id="social-handle" label="Handle" value={vals.handle}
          onChange={(e) => set("handle", e.target.value)} placeholder="dash_chef" />
        <Field id="social-display-name" label="Display name" value={vals.displayName}
          onChange={(e) => set("displayName", e.target.value)} placeholder="Alex" />
      </div>
      <Field id="social-city" label="City (optional)" value={vals.city}
        onChange={(e) => set("city", e.target.value)} placeholder="Los Angeles" />
    </div>
  );
}

export function useOptInForm(props: OptInFormProps, onDone?: () => void) {
  const [vals, setVals] = useState<OptInValues>({ birthDate: "", handle: "", displayName: "", city: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof OptInValues, v: string) => setVals((p) => ({ ...p, [k]: v }));

  function checkDob(): boolean {
    props.onClearAccessError();
    if (!vals.birthDate) { setError("Enter your full date of birth to confirm 18+ eligibility."); return false; }
    if (!isVerifiedAdult(vals.birthDate, localIsoDate(0))) { props.onMinorLocked(); onDone?.(); return false; }
    return true;
  }

  function checkIdentity() {
    const cleanHandle = vals.handle.trim().toLowerCase().replace(/^@/, "");
    if (!/^[a-z0-9_]{3,24}$/.test(cleanHandle)) {
      setError("Handle must be 3–24 lowercase letters, numbers, or underscores."); return null;
    }
    const cleanDisplayName = vals.displayName.trim();
    if (!cleanDisplayName) { setError("Enter a display name."); return null; }
    return { cleanHandle, cleanDisplayName };
  }

  async function submit(onInvalid?: (stage: "dob" | "identity") => void) {
    if (busy) return;
    setError(null);
    if (!checkDob()) { onInvalid?.("dob"); return; }
    const id = checkIdentity();
    if (!id) { onInvalid?.("identity"); return; }
    setBusy(true);
    const epoch = props.getSessionEpoch();
    try {
      const cleanCity = vals.city.trim();
      const saved = await saveSocialProfile({
        birthDate: vals.birthDate, handle: id.cleanHandle, displayName: id.cleanDisplayName, tribe: props.tribe,
        ...(cleanCity ? { city: cleanCity } : {}),
        consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
      });
      clearStashedTribePreference();
      if (props.getSessionEpoch() === epoch) { props.onJoined(saved); onDone?.(); }
      else await props.onRefetchAccount(currentAccountOrNull());
    } catch (c) {
      if (props.getSessionEpoch() === epoch && !isSocialRevocationError(c)) {
        setError(socialErrMsg(c, "Could not complete opt-in."));
      }
    } finally { setBusy(false); }
  }

  return { vals, set, busy, error, setError, checkDob, checkIdentity, submit };
}

export default function CommunityOptInCard(props: OptInFormProps) {
  const f = useOptInForm(props);
  return (
    <CardFrame as="section" size="md" title="Join JADOS Community">
      <p className="m-0 mt-1 text-caption text-muted">{OPT_IN_RULES_LINE}</p>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void f.submit(); }} className="mt-3 flex flex-col gap-3">
        {f.error && <Notice tone="error" title={f.error} />}
        <p className="m-0 text-caption text-graphite">{OPT_IN_CONSENT_COPY}</p>
        <Field
          id="social-dob" label="Date of birth (18+ check)" type="date"
          value={f.vals.birthDate} onChange={(e) => f.set("birthDate", e.target.value)}
        />
        <OptInIdentityFields vals={f.vals} set={f.set} />
        <TribeChips value={props.tribe} onChange={props.onTribeChange} label="Choose your JADOS Tribe" ariaLabel="Opt-in Tribe" />
        <Button type="submit" variant="primary" block disabled={f.busy} status={f.busy ? "pending" : "idle"}>
          Join JADOS Community
        </Button>
      </form>
    </CardFrame>
  );
}

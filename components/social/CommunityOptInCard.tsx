"use client";

import { useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { clearStashedTribePreference } from "@/components/social/tribe-preference";
import {
  isSocialRevocationError,
  saveSocialProfile,
  type SocialMeResponse,
} from "@/components/social/social-client";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { isVerifiedAdult } from "@/lib/social/adult";
import type { Tribe } from "@/lib/social/types";

export const OPT_IN_RULES_LINE =
  "18+ only · Food, Fitness & Health · Swimwear OK · Zero Shaming (4.5+ JADOS Spectrum)";

export const OPT_IN_CONSENT_COPY =
  "Every post, comment, and DM stays inside food, fitness, and health on a supportive 4.5+ JADOS Spectrum. Meal Companion remains private whether you join or not.";

export function todayIsoLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function validateOptInDob(birthDate: string): "ok" | "missing" | "minor" {
  if (!birthDate) return "missing";
  return isVerifiedAdult(birthDate, todayIsoLocal()) ? "ok" : "minor";
}

export function validateOptInIdentity(handle: string, displayName: string): {
  ok: true;
  cleanHandle: string;
  cleanDisplayName: string;
} | {
  ok: false;
  error: string;
} {
  const cleanHandle = handle.trim().toLowerCase().replace(/^@/, "");
  if (!/^[a-z0-9_]{3,24}$/.test(cleanHandle)) {
    return {
      ok: false,
      error: "Handle must be 3–24 lowercase letters, numbers, or underscores.",
    };
  }
  const cleanDisplayName = displayName.trim();
  if (!cleanDisplayName) {
    return { ok: false, error: "Enter a display name." };
  }
  return { ok: true, cleanHandle, cleanDisplayName };
}

export function OptInDobFields({
  birthDate,
  onBirthDateChange,
}: {
  birthDate: string;
  onBirthDateChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-caption text-graphite">{OPT_IN_RULES_LINE}</p>
      <Field
        id="social-dob"
        label="Date of birth (18+ check)"
        type="date"
        value={birthDate}
        onChange={(e) => onBirthDateChange(e.target.value)}
      />
    </div>
  );
}

export function OptInIdentityFields({
  handle,
  displayName,
  city,
  onHandleChange,
  onDisplayNameChange,
  onCityChange,
}: {
  handle: string;
  displayName: string;
  city: string;
  onHandleChange: (value: string) => void;
  onDisplayNameChange: (value: string) => void;
  onCityChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <Field
          id="social-handle"
          label="Handle"
          value={handle}
          onChange={(e) => onHandleChange(e.target.value)}
          placeholder="dash_chef"
        />
        <Field
          id="social-display-name"
          label="Display name"
          value={displayName}
          onChange={(e) => onDisplayNameChange(e.target.value)}
          placeholder="Alex"
        />
      </div>
      <Field
        id="social-city"
        label="City (optional)"
        value={city}
        onChange={(e) => onCityChange(e.target.value)}
        placeholder="Los Angeles"
      />
    </div>
  );
}

export function OptInTribeFields({
  tribe,
  onTribeChange,
}: {
  tribe: Tribe;
  onTribeChange: (next: Tribe) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-caption text-muted">Choose your JADOS Tribe</span>
        <div role="group" aria-label="Opt-in Tribe" className="pill-in flex gap-1.5 rounded-full p-1">
          <Chip selected={tribe === "sweet"} onClick={() => onTribeChange("sweet")}>
            Just A Dash Of Sugar
          </Chip>
          <Chip selected={tribe === "salty"} onClick={() => onTribeChange("salty")}>
            Just A Dash Of Salt
          </Chip>
        </div>
      </div>
      <p className="m-0 text-caption text-graphite">{OPT_IN_CONSENT_COPY}</p>
    </div>
  );
}

export type OptInFormProps = {
  tribe: Tribe;
  onTribeChange: (next: Tribe) => void;
  getSessionEpoch: () => number;
  onMinorLocked: () => void;
  onClearAccessError: () => void;
  onJoined: (data: SocialMeResponse) => void;
  onRefetchAccount: (account: AccountHandle | null) => Promise<void>;
};

export default function CommunityOptInCard({
  tribe,
  onTribeChange,
  getSessionEpoch,
  onMinorLocked,
  onClearAccessError,
  onJoined,
  onRefetchAccount,
}: OptInFormProps) {
  const [birthDate, setBirthDate] = useState("");
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [city, setCity] = useState("");
  const [optInBusy, setOptInBusy] = useState(false);
  const [optInError, setOptInError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (optInBusy) return;
    setOptInError(null);
    onClearAccessError();
    const dobCheck = validateOptInDob(birthDate);
    if (dobCheck === "missing") {
      setOptInError("Enter your full date of birth to confirm 18+ eligibility.");
      return;
    }
    if (dobCheck === "minor") {
      onMinorLocked();
      return;
    }
    const identity = validateOptInIdentity(handle, displayName);
    if (!identity.ok) {
      setOptInError(identity.error);
      return;
    }

    setOptInBusy(true);
    const epoch = getSessionEpoch();
    try {
      const cleanCity = city.trim();
      const saved = await saveSocialProfile({
        birthDate,
        handle: identity.cleanHandle,
        displayName: identity.cleanDisplayName,
        tribe,
        ...(cleanCity ? { city: cleanCity } : {}),
        consents: {
          weight_milestone: false,
          avg_meal_cost: false,
          active_streak: false,
        },
      });
      clearStashedTribePreference();
      if (getSessionEpoch() === epoch) onJoined(saved);
      else await onRefetchAccount(currentAccountOrNull());
    } catch (cause) {
      if (getSessionEpoch() === epoch && !isSocialRevocationError(cause)) {
        setOptInError(cause instanceof Error ? cause.message : "Could not complete opt-in.");
      }
    } finally {
      setOptInBusy(false);
    }
  }

  return (
    <CardFrame as="section" size="md" title="Join JADOS Community">
      <p className="m-0 mt-1 text-caption text-muted">{OPT_IN_RULES_LINE}</p>
      <form onSubmit={(e) => { void handleSubmit(e); }} className="mt-3 flex flex-col gap-3">
        {optInError && <Notice tone="error" title={optInError} />}
        <p className="m-0 text-caption text-graphite">{OPT_IN_CONSENT_COPY}</p>

        <Field
          id="social-dob"
          label="Date of birth (18+ check)"
          type="date"
          value={birthDate}
          onChange={(e) => setBirthDate(e.target.value)}
        />

        <OptInIdentityFields
          handle={handle}
          displayName={displayName}
          city={city}
          onHandleChange={setHandle}
          onDisplayNameChange={setDisplayName}
          onCityChange={setCity}
        />

        <div className="flex flex-col gap-1">
          <span className="text-caption text-muted">Choose your JADOS Tribe</span>
          <div role="group" aria-label="Opt-in Tribe" className="pill-in flex gap-1.5 rounded-full p-1">
            <Chip selected={tribe === "sweet"} onClick={() => onTribeChange("sweet")}>
              Just A Dash Of Sugar
            </Chip>
            <Chip selected={tribe === "salty"} onClick={() => onTribeChange("salty")}>
              Just A Dash Of Salt
            </Chip>
          </div>
        </div>

        <Button
          type="submit"
          variant="primary"
          block
          disabled={optInBusy}
          status={optInBusy ? "pending" : "idle"}
        >
          Join JADOS Community
        </Button>
      </form>
    </CardFrame>
  );
}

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

function todayIsoLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default function CommunityOptInCard({
  tribe,
  onTribeChange,
  getSessionEpoch,
  onMinorLocked,
  onClearAccessError,
  onJoined,
  onRefetchAccount,
}: {
  tribe: Tribe;
  onTribeChange: (next: Tribe) => void;
  getSessionEpoch: () => number;
  onMinorLocked: () => void;
  onClearAccessError: () => void;
  onJoined: (data: SocialMeResponse) => void;
  onRefetchAccount: (account: AccountHandle | null) => Promise<void>;
}) {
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
    if (!birthDate) {
      setOptInError("Enter your full date of birth to confirm 18+ eligibility.");
      return;
    }
    if (!isVerifiedAdult(birthDate, todayIsoLocal())) {
      onMinorLocked();
      return;
    }
    const cleanHandle = handle.trim().toLowerCase().replace(/^@/, "");
    if (!/^[a-z0-9_]{3,24}$/.test(cleanHandle)) {
      setOptInError("Handle must be 3–24 lowercase letters, numbers, or underscores.");
      return;
    }
    if (!displayName.trim()) {
      setOptInError("Enter a display name.");
      return;
    }

    setOptInBusy(true);
    const epoch = getSessionEpoch();
    try {
      const cleanCity = city.trim();
      const saved = await saveSocialProfile({
        birthDate,
        handle: cleanHandle,
        displayName: displayName.trim(),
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
      <p className="m-0 mt-1 text-caption text-muted">
        18+ only · Food, Fitness &amp; Health · Swimwear OK · Zero Shaming (4.5+ JADOS Spectrum)
      </p>
      <form onSubmit={(e) => { void handleSubmit(e); }} className="mt-3 flex flex-col gap-3">
        {optInError && <Notice tone="error" title={optInError} />}
        <p className="m-0 text-caption text-graphite">
          Every post, comment, and DM stays inside food, fitness, and health on a supportive
          4.5+ JADOS Spectrum. Meal Companion remains private whether you join or not.
        </p>

        <Field
          id="social-dob"
          label="Date of birth (18+ check)"
          type="date"
          value={birthDate}
          onChange={(e) => setBirthDate(e.target.value)}
        />

        <div className="grid grid-cols-2 gap-3">
          <Field
            id="social-handle"
            label="Handle"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            placeholder="dash_chef"
          />
          <Field
            id="social-display-name"
            label="Display name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Alex"
          />
        </div>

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

        <Field
          id="social-city"
          label="City (optional)"
          value={city}
          onChange={(e) => setCity(e.target.value)}
          placeholder="Los Angeles"
        />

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

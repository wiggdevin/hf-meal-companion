"use client";

import { useState, type FormEvent } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import {
  OptInDobFields,
  OptInIdentityFields,
  OptInTribeFields,
  validateOptInDob,
  validateOptInIdentity,
  type OptInFormProps,
} from "@/components/social/CommunityOptInCard";
import { clearStashedTribePreference } from "@/components/social/tribe-preference";
import { isSocialRevocationError, saveSocialProfile } from "@/components/social/social-client";
import { currentAccountOrNull } from "@/lib/device/account";

type OptInStep = 1 | 2 | 3;

const STEP_SUBTITLES: Record<OptInStep, string> = {
  1: "Step 1 of 3 · 18+ eligibility",
  2: "Step 2 of 3 · Your community profile",
  3: "Step 3 of 3 · Pick your tribe & join",
};

export default function OptInSheet({
  tribe,
  onTribeChange,
  getSessionEpoch,
  onMinorLocked,
  onClearAccessError,
  onJoined,
  onRefetchAccount,
  onClose,
}: OptInFormProps & {
  onClose: () => void;
}) {
  const [step, setStep] = useState<OptInStep>(1);
  const [birthDate, setBirthDate] = useState("");
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [city, setCity] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleNextFromDob() {
    setError(null);
    onClearAccessError();
    const check = validateOptInDob(birthDate);
    if (check === "missing") {
      setError("Enter your full date of birth to confirm 18+ eligibility.");
      return;
    }
    if (check === "minor") {
      onMinorLocked();
      onClose();
      return;
    }
    setStep(2);
  }

  function handleNextFromIdentity() {
    setError(null);
    const check = validateOptInIdentity(handle, displayName);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setStep(3);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (step === 1) {
      handleNextFromDob();
      return;
    }
    if (step === 2) {
      handleNextFromIdentity();
      return;
    }

    setError(null);
    onClearAccessError();
    const dobCheck = validateOptInDob(birthDate);
    if (dobCheck === "missing") {
      setStep(1);
      setError("Enter your full date of birth to confirm 18+ eligibility.");
      return;
    }
    if (dobCheck === "minor") {
      onMinorLocked();
      onClose();
      return;
    }
    const identity = validateOptInIdentity(handle, displayName);
    if (!identity.ok) {
      setStep(2);
      setError(identity.error);
      return;
    }

    setBusy(true);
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
      if (getSessionEpoch() === epoch) {
        onJoined(saved);
        onClose();
      } else {
        await onRefetchAccount(currentAccountOrNull());
      }
    } catch (cause) {
      if (getSessionEpoch() === epoch && !isSocialRevocationError(cause)) {
        setError(cause instanceof Error ? cause.message : "Could not complete opt-in.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title="Join JADOS Community"
      subtitle={STEP_SUBTITLES[step]}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <div className="step-bar" aria-hidden="true">
          {([1, 2, 3] as const).map((idx) => (
            <span
              key={idx}
              data-state={idx < step ? "done" : idx === step ? "active" : "pending"}
            />
          ))}
        </div>

        <form onSubmit={(e) => { void handleSubmit(e); }} className="flex flex-col gap-4">
          {error && <Notice tone="error" title={error} />}

          {step === 1 && (
            <OptInDobFields
              birthDate={birthDate}
              onBirthDateChange={setBirthDate}
            />
          )}

          {step === 2 && (
            <OptInIdentityFields
              handle={handle}
              displayName={displayName}
              city={city}
              onHandleChange={setHandle}
              onDisplayNameChange={setDisplayName}
              onCityChange={setCity}
            />
          )}

          {step === 3 && (
            <OptInTribeFields
              tribe={tribe}
              onTribeChange={onTribeChange}
            />
          )}

          <div className="flex items-center gap-2 pt-1">
            {step > 1 && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => {
                  setError(null);
                  setStep((prev) => (prev === 3 ? 2 : 1));
                }}
              >
                Back
              </Button>
            )}

            {step < 3 ? (
              <Button type="submit" variant="primary" size="md" block>
                Continue
              </Button>
            ) : (
              <Button
                type="submit"
                variant="primary"
                size="md"
                block
                disabled={busy}
                status={busy ? "pending" : "idle"}
              >
                Join JADOS Community
              </Button>
            )}
          </div>
        </form>
      </div>
    </Sheet>
  );
}

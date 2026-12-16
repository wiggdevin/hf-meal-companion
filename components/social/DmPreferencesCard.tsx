"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import {
  getDmPreferences,
  saveDmPreferences,
} from "@/components/social/social-clubs-client";
import type { DmAllowScope, DmPreferencesView } from "@/lib/social/types";

const DM_SCOPES: readonly { id: DmAllowScope; label: string }[] = [
  { id: "none", label: "No one (default)" },
  { id: "mutuals", label: "Mutual followers" },
  { id: "members", label: "Community members" },
];

const DEFAULT_PREFS: DmPreferencesView = {
  allowDmsFrom: "none",
  dailyCap: 20,
  cooldownSeconds: 30,
  updatedAt: null,
};

export default function DmPreferencesCard({
  defaultOpen = false,
}: {
  defaultOpen?: boolean;
}) {
  const panelId = useId().replace(/:/g, "");
  const [open, setOpen] = useState(defaultOpen);
  const [loaded, setLoaded] = useState(false);
  const [allowDmsFrom, setAllowDmsFrom] = useState<DmAllowScope>(DEFAULT_PREFS.allowDmsFrom);
  const [dailyCap, setDailyCap] = useState(String(DEFAULT_PREFS.dailyCap));
  const [cooldownSeconds, setCooldownSeconds] = useState(String(DEFAULT_PREFS.cooldownSeconds));
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || loaded) return;
    let live = true;
    void getDmPreferences()
      .then((res) => {
        if (!live) return;
        const prefs = res.preferences ?? DEFAULT_PREFS;
        setAllowDmsFrom(prefs.allowDmsFrom);
        setDailyCap(String(prefs.dailyCap));
        setCooldownSeconds(String(prefs.cooldownSeconds));
        setError(null);
      })
      .catch((cause) => {
        if (!live) return;
        setError(cause instanceof Error ? cause.message : "Could not load messaging settings.");
      })
      .finally(() => {
        if (live) setLoaded(true);
      });
    return () => { live = false; };
  }, [open, loaded]);

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const capNum = Number(dailyCap);
    const coolNum = Number(cooldownSeconds);
    if (!Number.isInteger(capNum) || capNum < 1 || capNum > 100) {
      setError("Daily cap must be a whole number between 1 and 100.");
      return;
    }
    if (!Number.isInteger(coolNum) || coolNum < 5 || coolNum > 3600) {
      setError("Cooldown must be a whole number between 5 and 3600 seconds.");
      return;
    }

    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await saveDmPreferences({
        allowDmsFrom,
        dailyCap: capNum,
        cooldownSeconds: coolNum,
      });
      const next = res.preferences ?? { allowDmsFrom, dailyCap: capNum, cooldownSeconds: coolNum, updatedAt: null };
      setAllowDmsFrom(next.allowDmsFrom);
      setDailyCap(String(next.dailyCap));
      setCooldownSeconds(String(next.cooldownSeconds));
      setSavedNotice("Messaging safety preferences saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save messaging settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="flex flex-col gap-2" data-testid="dm-preferences-card">
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="md"
          aria-expanded={open}
          aria-controls={`${panelId}-dm-prefs`}
          onClick={() => setOpen((prev) => !prev)}
        >
          Messaging safety (07b)
        </Button>
      </div>

      <DisclosurePanel id={`${panelId}-dm-prefs`} open={open} keepMounted={false}>
        <form
          onSubmit={(e) => { void handleSave(e); }}
          className="flex flex-col gap-3 rounded-[16px] bg-fog p-3"
        >
          <p className="m-0 text-tiny text-graphite">
            Direct messages stay closed until 07b moderation opens. Choose who may message you and
            your per-sender limits in advance.
          </p>

          {error && <Notice tone="error" title={error} onDismiss={() => setError(null)} />}
          {savedNotice && <Notice tone="info" title={savedNotice} onDismiss={() => setSavedNotice(null)} />}

          {!loaded ? (
            <div className="h-16 rounded-[12px] bg-fog" role="status" aria-label="Loading messaging settings" />
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-caption text-muted">Who can direct message you</span>
                <div role="group" aria-label="Direct message opt-in" className="flex flex-wrap gap-1.5">
                  {DM_SCOPES.map((scope) => (
                    <Chip
                      key={scope.id}
                      selected={allowDmsFrom === scope.id}
                      onClick={() => setAllowDmsFrom(scope.id)}
                    >
                      {scope.label}
                    </Chip>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Field
                  id={`${panelId}-daily-cap`}
                  label="Daily cap (1–100)"
                  type="number"
                  min={1}
                  max={100}
                  value={dailyCap}
                  onChange={(e) => setDailyCap(e.target.value)}
                />
                <Field
                  id={`${panelId}-cooldown`}
                  label="Cooldown sec (5–3600)"
                  type="number"
                  min={5}
                  max={3600}
                  value={cooldownSeconds}
                  onChange={(e) => setCooldownSeconds(e.target.value)}
                />
              </div>

              <Button
                type="submit"
                variant="secondary"
                size="md"
                block
                disabled={saving}
                status={saving ? "pending" : "idle"}
              >
                Save messaging settings
              </Button>
            </>
          )}
        </form>
      </DisclosurePanel>
    </section>
  );
}

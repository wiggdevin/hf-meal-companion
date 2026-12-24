"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { getDmPreferences, saveDmPreferences, socialErrMsg } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import type { DmAllowScope, DmPreferencesView } from "@/lib/social/types";

const DM_SCOPES: readonly { id: DmAllowScope; label: string }[] = [
  { id: "none", label: "No one (default)" },
  { id: "mutuals", label: "Mutual followers" },
  { id: "members", label: "Community members" },
];
const DEFAULTS = { scope: "none" as DmAllowScope, dailyCap: "20", cooldown: "30" };
const fromView = (p: DmPreferencesView) => ({
  scope: p.allowDmsFrom, dailyCap: String(p.dailyCap), cooldown: String(p.cooldownSeconds),
});

export default function DmPreferencesCard({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const panelId = useId().replace(/:/g, "");
  const [open, setOpen] = useState(defaultOpen);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [vals, setVals] = useState(DEFAULTS);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || loaded || loadError) return;
    let live = true;
    void getDmPreferences()
      .then((res) => { if (live) { setVals(res.preferences ? fromView(res.preferences) : DEFAULTS); setLoaded(true); } })
      .catch((c) => { if (live) setLoadError(socialErrMsg(c, "Could not load messaging settings.")); });
    return () => { live = false; };
  }, [open, loaded, loadError]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const cap = Number(vals.dailyCap);
    const cool = Number(vals.cooldown);
    if (!Number.isInteger(cap) || cap < 1 || cap > 100) {
      setError("Daily cap must be a whole number between 1 and 100."); return;
    }
    if (!Number.isInteger(cool) || cool < 5 || cool > 3600) {
      setError("Cooldown must be a whole number between 5 and 3600 seconds."); return;
    }
    setSaving(true); setError(null); setSavedNotice(null);
    try {
      const res = await saveDmPreferences({ allowDmsFrom: vals.scope, dailyCap: cap, cooldownSeconds: cool });
      setVals(res.preferences ? fromView(res.preferences) : { scope: vals.scope, dailyCap: String(cap), cooldown: String(cool) });
      setSavedNotice("Messaging safety preferences saved.");
    } catch (c) { setError(socialErrMsg(c, "Could not save messaging settings.")); } finally { setSaving(false); }
  }

  return (
    <section className="flex flex-col gap-2" data-testid="dm-preferences-card">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="md" aria-expanded={open} aria-controls={`${panelId}-dm-prefs`} onClick={() => setOpen((p) => !p)}>
          Messaging safety (07b)
        </Button>
      </div>
      <DisclosurePanel id={`${panelId}-dm-prefs`} open={open} keepMounted={false}>
        <form onSubmit={(e) => { void handleSave(e); }} className="flex flex-col gap-3 rounded-[16px] bg-fog p-3">
          <p className="m-0 text-tiny text-graphite">
            Direct messages stay closed until 07b moderation opens. Choose who may message you and your per-sender limits in advance.
          </p>
          {error && <Notice tone="error" title={error} onDismiss={() => setError(null)} />}
          {savedNotice && <Notice tone="info" title={savedNotice} onDismiss={() => setSavedNotice(null)} />}
          {/* No form after a failed load: saving its defaults would replace the settings that could not be read. */}
          {loadError ? (
            <Notice tone="error" title={loadError} action={{ label: "Try again", onClick: () => setLoadError(null) }} />
          ) : !loaded ? (
            <div className="h-16 rounded-[12px] bg-fog" role="status" aria-label="Loading messaging settings" />
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-caption text-muted">Who can direct message you</span>
                <div role="group" aria-label="Direct message opt-in" className="flex flex-wrap gap-1.5">
                  {DM_SCOPES.map((s) => (
                    <Chip key={s.id} selected={vals.scope === s.id} onClick={() => setVals((v) => ({ ...v, scope: s.id }))}>
                      {s.label}
                    </Chip>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field
                  id={`${panelId}-daily-cap`} label="Daily cap (1–100)" type="number" min={1} max={100}
                  value={vals.dailyCap} onChange={(e) => setVals((v) => ({ ...v, dailyCap: e.target.value }))}
                />
                <Field
                  id={`${panelId}-cooldown`} label="Cooldown sec (5–3600)" type="number" min={5} max={3600}
                  value={vals.cooldown} onChange={(e) => setVals((v) => ({ ...v, cooldown: e.target.value }))}
                />
              </div>
              <Button type="submit" variant="secondary" size="md" block disabled={saving} status={saving ? "pending" : "idle"}>
                Save messaging settings
              </Button>
            </>
          )}
        </form>
      </DisclosurePanel>
    </section>
  );
}

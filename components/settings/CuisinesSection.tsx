"use client";
import { useEffect, useRef, useState } from "react";
import CuisineChips, { cuisineCount } from "@/components/CuisineChips";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import GlassSelect from "@/components/ui/GlassSelect";
import TasteChipsField, { tasteDislikeLabel, tasteWriteFailure, unwrapTasteOutcome } from "@/components/profile/TasteChipsField";
import { newTasteDislikeActionId, removeTasteDislike, undoRemoveTasteDislike } from "@/lib/profile/taste-dislike-remove-client";
import { countryFromValue, countryOptions, countryValue } from "@/lib/profile/countries";
import { cuisinesFrom, type CuisineKey } from "@/lib/profile/cuisines";
import { savePlaceSetting, type PlacePatch } from "@/lib/profile/cuisines-client";
import { readTasteChipsEnabled, type TasteChipsAvailability } from "@/lib/profile/taste-enabled-client";
import type { TasteDislike } from "@/lib/profile/taste";
import type { ProfileDietPrefs } from "@/lib/sync/user-settings";
import type { Settings } from "@/lib/types";
import Card from "./Card";
import NoticeTurn from "./NoticeTurn";
import SettingsSection from "./Section";
import { CAPTION, FIELD_LABEL } from "./settings-styles";
import { useSettingsWrite } from "./use-settings-write";

const dislikesFromRaw = (row: Record<string, unknown> | null | undefined): readonly TasteDislike[] => {
  const d = ((row?.diet_prefs as { taste?: unknown } | undefined)?.taste as { dislikes?: unknown } | undefined)?.dislikes;
  return Array.isArray(d) ? d.filter((x): x is TasteDislike => typeof x === "string") : [];
};
const BG = { background: "var(--grad-ink)" };

export default function CuisinesSection({ settings }: { settings: Settings }) {
  const [cuisines, setCuisines] = useState<CuisineKey[] | null>(null), [country, setCountry] = useState<string | null>(null);
  const [tasteAvailable, setTasteAvailable] = useState<TasteChipsAvailability>("unknown"), [inFlight, setInFlight] = useState(0);
  const stored = JSON.stringify([settings.cuisines ?? null, settings.countryCode ?? null]);
  const [seen, setSeen] = useState(stored);
  if (seen !== stored) { setSeen(stored); if (inFlight === 0) { setCuisines(null); setCountry(null); } }

  const shownCuisines = cuisines ?? cuisinesFrom(settings.cuisines), shownCountry = country ?? countryValue(settings.countryCode);
  const { feedback, write: send } = useSettingsWrite<PlacePatch>(async (patch) => {
    try { await savePlaceSetting(patch); } finally { setInFlight((n) => n - 1); }
  });
  const write = (patch: PlacePatch) => { setInFlight((n) => n + 1); send(patch); };
  const dislikes = (settings.dietPrefs as ProfileDietPrefs | null | undefined)?.taste?.dislikes ?? [];
  const tasteFeedback = useActionFeedback(), dislikeBusy = useRef(false);
  const [dislikeBusyKey, setDislikeBusyKey] = useState<TasteDislike | null>(null);
  const dislikeActionIds = useRef<Map<TasteDislike, string>>(new Map()).current;

  const runDislike = <T,>(key: TasteDislike, work: () => Promise<T>,
    onDone: (r: { ok: true; value: T } | { ok: false; error: unknown }) => void) => {
    if (dislikeBusy.current) return;
    dislikeBusy.current = true; setDislikeBusyKey(key);
    void tasteFeedback.run(work, { kind: "commit", confirm: "notice", failureMessage: tasteWriteFailure }).then((r) => {
      dislikeBusy.current = false; setDislikeBusyKey(null); onDone(r);
    });
  };
  const undoDislike = (actionId: string, key: TasteDislike) => {
    const sent = unwrapTasteOutcome(undoRemoveTasteDislike(actionId));
    runDislike(key, () => sent, (r) => {
      if (!r.ok) {
        tasteFeedback.notify({ tone: "error", message: tasteWriteFailure(r.error), action: { label: "Try again", action: () => undoDislike(actionId, key) } });
        return;
      }
      const message = dislikesFromRaw(r.value.settings).includes(key) ? "Back."
        : r.value.capped ? "Couldn't bring that back — the limit is reached." : "Not restored — it was changed since.";
      tasteFeedback.notify({ tone: message === "Back." ? "success" : "changed", message });
    });
  };
  const removeDislike = (key: TasteDislike) => {
    const actionId = dislikeActionIds.get(key) ?? newTasteDislikeActionId();
    dislikeActionIds.set(key, actionId);
    const sent = unwrapTasteOutcome(removeTasteDislike(key, { actionId }));
    runDislike(key, () => sent, (r) => {
      if (!r.ok) return;
      dislikeActionIds.delete(key);
      if (r.value.status === "already_gone") { tasteFeedback.notify({ tone: "changed", message: "Already removed." }); return; }
      const id = r.value.actionId;
      tasteFeedback.notify({ tone: "success", message: "Removed.", action: { label: "Undo", action: () => undoDislike(id, key) } });
    });
  };

  useEffect(() => {
    let live = true;
    void readTasteChipsEnabled().then((r) => { if (live) setTasteAvailable(r); }, () => {});
    return () => { live = false; };
  }, []);

  return <SettingsSection title="Cuisines and country" titled={false}>
    <NoticeTurn message={feedback.notice?.message}><ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} /></NoticeTurn>
    <NoticeTurn message={tasteFeedback.notice?.message}><ActionFeedbackToast notice={tasteFeedback.notice} onDismiss={tasteFeedback.dismiss} /></NoticeTurn>
    <Card feedback={feedback.phase}>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
        <legend className={`mb-1.5 ${FIELD_LABEL}`}>Cuisines you like</legend>
        <span className={CAPTION}>Optional. Food ideas will lean toward these. They never rule a food out.</span>
        <CuisineChips label="Cuisines you like" value={shownCuisines}
          onChange={(next) => { setCuisines(next); write({ cuisines: next }); }} />
        <span className={CAPTION} aria-live="polite">{cuisineCount(shownCuisines.length)}</span>
      </fieldset>
      <div className="flex min-w-0 flex-col gap-2.5">
        <label htmlFor="settings-country" className={FIELD_LABEL}>Country</label>
        <GlassSelect id="settings-country" aria-label="Country" aria-describedby="settings-country-help"
          value={shownCountry} options={countryOptions()}
          onChange={(v) => { if (v !== shownCountry) { setCountry(v); write({ countryCode: countryFromValue(v) }); } }} />
        <span id="settings-country-help" className={CAPTION}>
          Optional. Food ideas start from what people in the United States often eat, unless you choose another country. We never read it from your location.</span>
      </div>
    </Card>
    {(tasteAvailable === "enabled" || dislikes.length > 0) && <Card>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
        <legend className={`mb-1.5 ${FIELD_LABEL}`}>Your taste</legend>
        <span className={CAPTION}>A dislike only lowers how often a food comes up — it never rules a food out.</span>
        {dislikes.length > 0 && <div role="group" aria-label="Your current taste dislikes" className="flex flex-wrap gap-2">
          {dislikes.map((key) => {
            const label = tasteDislikeLabel(key);
            return <div key={key} className="pill inline-flex items-center overflow-hidden">
              <span className="flex h-11 items-center rounded-l-full px-4 text-tiny font-normal text-on-primary" style={BG}>{label}</span>
              <button type="button" aria-label={`Remove ${label} from your taste dislikes`} disabled={dislikeBusyKey !== null}
                onClick={() => removeDislike(key)} style={BG}
                className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-r-full text-on-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-on-primary disabled:opacity-40">×</button>
            </div>;
          })}
        </div>}
        <TasteChipsField source="settings" availability={tasteAvailable} onDisabled={() => setTasteAvailable("disabled")} />
      </fieldset>
    </Card>}
  </SettingsSection>;
}

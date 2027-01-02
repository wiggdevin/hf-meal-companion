"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import ActionFeedbackToast from "@/components/ui/ActionFeedback";
import Chip from "@/components/ui/Chip";
import { AccountChanged } from "@/lib/device/account";
import { formatWeight } from "@/lib/health/units";
import { todayIso } from "@/lib/settings/date";
import { loadStore, saveStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { ProfileDietPrefs } from "@/lib/sync/user-settings";
import { waterGoalWeightKg } from "@/lib/today/water-and-weight";
import type { Settings } from "@/lib/types";
import { goalColumnFor, WATER_GOAL_MIN, WATER_GOAL_UI_MAX } from "@/lib/water";
import { readWaterSettings, setGoal, setWaterPrefs, type WaterSettings } from "@/lib/water-client";
import { hasManualGoal, resolveWaterGoal, waterWeightKg } from "@/lib/water-goal";
import { waterUnitFor, type WaterGoalMode, type WaterPrefs } from "@/lib/water-prefs";
import { formatWater, UNIT_NAMES, WATER_UNITS, type WaterUnit } from "@/lib/water-units";
import Card from "./Card";
import NoticeTurn from "./NoticeTurn";
import SettingsSection from "./Section";
import { useSettingsWrite } from "./use-settings-write";
import { CAPTION, FIELD_LABEL, ROW_TITLE, ROW_VALUE } from "./settings-styles";

type WaterPatch = { unit: WaterUnit } | { mode: WaterGoalMode; start?: [training: number, rest: number] } | { cups: number; dayType: "training-10" | "rest" };
const EMPTY: WaterSettings = { stored: {}, prefs: {}, profileWeightKg: null };
const MARK = "flex h-7 w-7 items-center justify-center rounded-full border border-hairline text-body-md leading-none text-graphite";

function mirrorPrefs(prefs: WaterPrefs): void {
  try {
    const store = loadStore();
    const dietPrefs: ProfileDietPrefs = { ...(store.settings.dietPrefs ?? { flags: [] }), water: prefs };
    saveStore({ ...store, settings: { ...store.settings, dietPrefs } }, { silent: true });
  } catch (e) { if (!(e instanceof AccountChanged)) throw e; }
}

export default function WaterSection({ settings }: { settings: Settings }) {
  const [water, setWater] = useState<WaterSettings | null>(null);
  // A sync can bring a goal set on another device. An unsaved tap wins on screen until it is stored, then the row is read again.
  const writes = useRef(0), latest = useRef(0);
  const read = useCallback(() => {
    if (writes.current > 0) return;
    const run = ++latest.current;
    void readWaterSettings().then((row) => { if (run === latest.current) setWater(row); }).catch(() => {});
  }, []);
  useEffect(() => {
    read(); window.addEventListener(SYNCED_EVENT, read);
    return () => { latest.current += 1; window.removeEventListener(SYNCED_EVENT, read); };
  }, [read]);
  const cur = water ?? EMPTY;
  const prefs: WaterPrefs = water?.prefs ?? (settings.dietPrefs as ProfileDietPrefs | null | undefined)?.water ?? {};
  const unit = waterUnitFor(prefs), weightKg = waterWeightKg(waterGoalWeightKg(todayIso(), settings), cur.profileWeightKg);
  const rest = resolveWaterGoal({ dayType: "rest", stored: cur.stored, prefs, weightKg });
  const training = resolveWaterGoal({ dayType: "training-10", stored: cur.stored, prefs, weightKg });
  const autoLine = rest.autoCups === training.autoCups ? `${formatWater(rest.autoCups, unit)} a day`
    : `${formatWater(rest.autoCups, unit)} a day, ${formatWater(training.autoCups, unit)} on training days`;

  const { feedback, write } = useSettingsWrite<WaterPatch>(async (patch) => {
    try {
      if ("unit" in patch || "mode" in patch) {
        mirrorPrefs(await setWaterPrefs("unit" in patch ? { unit: patch.unit } : { goal: patch.mode }));
        // The save may have read goals this phone had not seen: only an account without any starts from the auto numbers.
        if ("mode" in patch && patch.start && !hasManualGoal((await readWaterSettings()).stored)) {
          await setGoal(patch.start[0], "training-10"); await setGoal(patch.start[1], "rest");
        }
        return;
      }
      await setGoal(patch.cups, patch.dayType); mirrorPrefs({ ...prefs, goal: "manual" });
    } finally { writes.current -= 1; read(); }
  });
  const change = (p: WaterPatch) => {
    writes.current += 1; latest.current += 1;
    setWater((w) => {
      const b = w ?? cur;
      if ("unit" in p) return { ...b, prefs: { ...b.prefs, unit: p.unit } };
      if ("mode" in p) return { ...b, prefs: { ...b.prefs, goal: p.mode },
        stored: p.start ? { ...b.stored, water_goal_cups_training: p.start[0], water_goal_cups_rest: p.start[1] } : b.stored };
      return { ...b, prefs: { ...b.prefs, goal: "manual" }, stored: { ...b.stored, [goalColumnFor(p.dayType)]: p.cups } };
    });
    write(p);
  };
  const chooseMode = (mode: WaterGoalMode) => {
    if (mode === rest.mode) return;
    change(mode === "manual" && !hasManualGoal(cur.stored) ? { mode, start: [training.autoCups, rest.autoCups] } : { mode });
  };
  const stepper = (label: string, cups: number, dayType: "training-10" | "rest") => (
    <div key={dayType} className="flex min-h-11 items-center justify-between gap-3">
      <span className={ROW_TITLE}>{label}</span>
      <div role="group" aria-label={`${label} water goal`} className="flex items-center">
        {([[-1, WATER_GOAL_MIN, "Lower", "−"], [1, WATER_GOAL_UI_MAX, "Raise", "+"]] as const).flatMap(([d, lim, verb, g]) => [
          <button key={verb} type="button" aria-label={`${verb} the ${label.toLowerCase()} goal`}
            disabled={d < 0 ? cups <= lim : cups >= lim} onClick={() => change({ cups: cups + d, dayType })}
            className="tap flex h-11 w-11 items-center justify-center disabled:opacity-40">
            <span aria-hidden="true" className={MARK}>{g}</span></button>,
          ...(d < 0 ? [<output key="v" aria-live="polite" className={`min-w-20 text-center tabular-nums ${ROW_VALUE}`}>{formatWater(cups, unit)}</output>] : []),
        ])}
      </div>
    </div>
  );

  return <SettingsSection title="Water" titled={false}>
    <NoticeTurn message={feedback.notice?.message}><ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} /></NoticeTurn>
    <Card feedback={feedback.phase}>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
        <legend className={`mb-1.5 ${FIELD_LABEL}`}>Units</legend>
        <div role="group" className="pill-in grid min-h-11 grid-cols-3 gap-1 p-1" aria-label="Water unit">
          {WATER_UNITS.map((c) => <Chip key={c} aria-label={UNIT_NAMES[c]} selected={unit === c}
            onClick={() => { if (unit !== c) change({ unit: c }); }}>{c}</Chip>)}
        </div>
        <span className={CAPTION}>A cup is 8 oz (237 ml). Today and the overview count in this unit.</span>
      </fieldset>
      {water && <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
        <legend className={`mb-1.5 ${FIELD_LABEL}`}>Daily goal</legend>
        <div role="group" className="pill-in grid min-h-11 grid-cols-2 gap-1 p-1" aria-label="Water goal">
          <Chip aria-label="Auto (from your weight)" selected={rest.mode === "auto"} onClick={() => chooseMode("auto")}>Auto</Chip>
          <Chip aria-label="My own goal" selected={rest.mode === "manual"} onClick={() => chooseMode("manual")}>My own</Chip>
        </div>
        {rest.mode === "auto" ? <span className={CAPTION}>
          {weightKg === null ? `${autoLine} until your profile has a weight.`
            : `From your weight (${formatWeight(weightKg, settings.weightUnit ?? "lb")}): ${autoLine}.`}
        </span> : <>
          {stepper("Training days", training.manualCups, "training-10")}
          {stepper("Rest days", rest.manualCups, "rest")}
          <span className={CAPTION}>Auto (from your weight) is available: {autoLine}.</span>
        </>}
      </fieldset>}
    </Card>
  </SettingsSection>;
}

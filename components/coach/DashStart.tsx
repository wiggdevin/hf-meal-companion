"use client";

import { useEffect, useMemo, useReducer } from "react";
import type { ChatScope } from "@/components/dock/chat-scope";
import GenUi from "@/components/genui/GenUi";
import { localDate } from "@/lib/coach/chat-state";
import { openProgramBuilder } from "@/lib/coach/program-intent";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { startSpec, type StartReadings } from "@/lib/genui/start";
import { LOG_QUEUED_EVENT } from "@/lib/log/pending";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import type { ResolvedDay } from "@/lib/types";

const WHOLE_APP: ChatScope = { kind: "global" };
const isLogged = (day: ResolvedDay) => day.slots.some((slot) => slot.eaten) || day.extras.length > 0;

/** Reads the phone's own copy. It fetches nothing, so the screen is there at once and offline too. */
function readStart(scope: ChatScope, tz: string): StartReadings {
  const today = localDate(tz), date = (scope.kind === "page" && scope.date) || today, owner = currentAccountOrNull();
  if (!owner || !isCurrent(owner)) return { today, date, eaten: null, partial: false, targets: null, week: [] };
  const store = loadStore();
  const read = (at: string) => resolveStripDay(store, at, { accepted: null, recipeAccessEnabled: false, ruleReviewReady: false });
  const day = read(date), eaten = isLogged(day) ? day.consumed : null;
  return { today, date, eaten, partial: eaten !== null && dayHasPartialNutrition(day), targets: day.targets,
    week: Array.from({ length: 7 }, (_, i) => {
      const at = shiftCalendarDay(today, i - 6), label = "SMTWTFS"[new Date(`${at}T12:00:00`).getDay()];
      const on = store.days[at] ? read(at) : null;
      return { date: at, label, value: on && isLogged(on) && !dayHasPartialNutrition(on) ? Math.round(on.consumed.protein) : null };
    }) };
}

/** What Dash shows before the first question: a generated screen for the page it opened on. */
export default function DashStart({ scope = WHOLE_APP, tz, send, disabled }: {
  scope?: ChatScope; tz: string; send: (text: string) => boolean; disabled: boolean;
}) {
  // The phone's copy can change while Dash is open: a sync, or a meal logged from the box below.
  const [changes, reread] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const events = [SYNCED_EVENT, LOG_QUEUED_EVENT];
    for (const event of events) window.addEventListener(event, reread);
    return () => { for (const event of events) window.removeEventListener(event, reread); };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `changes` is the signal that what readStart reads is new.
  const spec = useMemo(() => startSpec(scope, readStart(scope, tz)), [scope, tz, changes]);
  return <GenUi spec={spec} live={!disabled} onAction={(action) => action.name === "program" ? openProgramBuilder() : send(action.params.text)} />;
}

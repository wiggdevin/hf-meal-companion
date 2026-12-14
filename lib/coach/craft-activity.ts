/** Local demo references are handles only. Read fresh data before every answer or preview. */
import { z } from "zod";
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { dateInZone } from "@/lib/zoned-time";
import { distanceText, kindText, titleText } from "@/lib/training/figures";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { readTracks } from "@/lib/training/tracks-client";
import { readShare, readShares, previewShare, type ReadyShare } from "@/lib/training/shares-client";
import type { ActivityCard } from "@/lib/training/shares";
import { resolveCraftRef, type CraftIntent, type CraftRef } from "./craft-intent";

export type ActivityIntent = Extract<CraftIntent, { action: "show" | "share" }>;
type Choice = CraftRef & { date?: string };
export type Result =
  | { state: "choose"; choices: CraftRef[] }
  | { state: "summary"; ref: CraftRef; detail: string }
  | { state: "preview"; ref: CraftRef; share: ReadyShare }
  | { state: "card"; ref: CraftRef; card: ActivityCard }
  | { state: "notice"; text: string };

const recent = z.object({ recent: z.array(z.object({
  id: z.uuid(), title: z.string().nullable(), kind: z.enum(["lift", "run", "ride"]), startedAt: z.iso.datetime(), tz: z.string(),
})) });
const day = z.object({
  accountId: z.uuid(), date: z.iso.date(),
  training: z.object({ sessions: z.array(z.object({
    id: z.uuid(), kind: z.enum(["lift", "run", "ride"]), status: z.string(), distanceM: z.number().nullable(),
    sets: z.array(z.object({ exercise: z.string(), done: z.boolean() })),
  })) }),
});

async function get(h: AccountHandle, path: string, signal: AbortSignal) {
  const res = await accountFetch(h, path, { cache: "no-store", signal });
  if (!res.ok) throw new Error("Activity read failed");
  return accountJson<unknown>(h, res);
}

const moment = (at: string, tz: string) => new Date(at).toLocaleString("en-US", {
  timeZone: tz, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
});

async function choices(h: AccountHandle, kind: CraftRef["kind"], unit: DistanceUnit, signal: AbortSignal): Promise<Choice[]> {
  if (kind === "card") {
    const feed = await readShares(h, signal);
    if (!feed.ok) throw new Error("No feed");
    return feed.value.cards.map(c => ({ kind, id: c.id, source: "card",
      label: [c.kind + (c.mine ? " to @" + c.viewer : " from @" + c.owner),
        c.kind === "lift" ? c.exercises.slice(0, 3).join(", ") : distanceText(c.distanceM, unit)].filter(Boolean).join(" · ") }));
  }
  const rows: Choice[] = [];
  const list = recent.parse(await get(h, "/api/training/sessions", signal));
  for (const row of list.recent) {
    if (row.kind !== kind) continue;
    const date = dateInZone(new Date(row.startedAt), row.tz);
    if (!date) throw new Error("Invalid date");
    rows.push({ kind, id: row.id, source: "session", date,
      label: titleText({ kind: row.kind, title: row.title }) + " · " + moment(row.startedAt, row.tz) });
  }
  if (kind !== "lift") {
    const routes = await readTracks(h, { signal });
    if (routes.state !== "read") throw new Error("No routes");
    for (const row of routes.tracks) {
      if (row.sport !== kind) continue;
      rows.push({ kind, id: row.workoutId, source: "track",
        label: kindText(kind) + " · " + moment(row.start, row.tz) +
          " · " + distanceText(row.distanceM, unit) });
    }
  }
  return rows;
}

export async function readCraftActivity(h: AccountHandle, ask: ActivityIntent, last: CraftRef | undefined,
  unit: DistanceUnit, signal: AbortSignal): Promise<Result> {
  const list = await choices(h, ask.kind, unit, signal);
  const found = resolveCraftRef(list, ask.kind, last);
  if (!found.length) return { state: "notice", text: last?.kind === ask.kind
    ? "That activity is no longer available. Clear the selection to choose again."
    : "No matching recent activity is available for this account." };
  if (found.length > 1) return { state: "choose", choices: found };
  const ref = found[0];
  if (ref.source === "card") {
    const answer = await readShare(h, ref.id, signal);
    if (!answer.ok && answer.trouble !== "unavailable") throw new Error("Card read failed");
    return answer.ok ? { state: "card", ref, card: answer.value }
      : { state: "notice", text: "That card is no longer available." };
  }
  if (ask.action === "share") {
    if (ref.source === "session" && ref.kind !== "lift") {
      return { state: "notice", text: `Only ${ref.kind === "ride" ? "rides" : "runs"} with a saved route can be shared here.` };
    }
    const response = await previewShare(h, { kind: ref.source === "track" ? "track" : "lift",
      id: ref.id, viewer: ask.viewer }, signal);
    return response.ok && response.value.preview.kind === ref.kind
      ? { state: "preview", ref, share: response.value }
      : { state: "notice", text: "I couldn’t preview that share. Check the activity and viewer in Train." };
  }
  if (ref.source === "track") return { state: "summary", ref, detail: "Private route. Only the distance and start time are shown here." };
  const date = list.find(r => r.id === ref.id && r.source === ref.source)?.date;
  if (!date) throw new Error("No date");
  const detail = day.parse(await get(h, "/api/prototype/day?date=" + date, signal));
  const session = detail.training.sessions.find(row => row.id === ref.id && row.kind === ref.kind && row.status === "finished");
  if (detail.accountId !== h.userId || detail.date !== date || !session) throw new Error("Session changed");
  const done = session.sets.filter(s => s.done);
  return { state: "summary", ref, detail: session.kind !== "lift"
    ? session.distanceM === null ? "Distance wasn’t recorded." : distanceText(session.distanceM, unit)
    : done.length + (done.length === 1 ? " completed set" : " completed sets") +
      " · " + (Array.from(new Set(done.map(s => s.exercise))).join(", ") || "No logged exercises") };
}

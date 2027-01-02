import { ringNights, type Documents } from "@/lib/oura/details";

const names = new Map<string,keyof Documents>([
  ["sleep","sleep"],["sleepmodel","sleep"],["modifiedsleepmodel","sleep"],["dailysleep","scores"],["dailyactivity","activity"],["dailyreadiness","readiness"],
  ["dailyspo2","oxygen"],["dailystress","stress"],["dailyresilience","resilience"],["dailyresiliencemodel","resilience"],
  ["workout","workouts"],["workouts","workouts"],
]);
// Accept API route names, OpenAPI model names (e.g. PublicDailySleep),
// and Membership Hub collection names (e.g. sleepmodel and dailysleep).
export function ringCollection(name: string) {
  const key = name.toLowerCase().replace(/\.(json|csv)$/,"").replace(/[^a-z0-9]/g,"");
  return names.get(key.replace(/^(public|oura)/,""));
}
const record = (v: unknown): v is Record<string,unknown> => v != null && typeof v === "object" && !Array.isArray(v);

// A score with no collection name is ambiguous. Infer only distinctive fields.
function guess(row: Record<string, unknown>): keyof Documents | undefined {
  if ("total_sleep_duration" in row || "bedtime_end" in row) return "sleep";
  if ("steps" in row || "active_calories" in row) return "activity";
  if ("temperature_deviation" in row) return "readiness";
  if ("spo2_percentage" in row) return "oxygen";
  if ("stress_high" in row || "recovery_high" in row) return "stress";
  if ("level" in row && "contributors" in row) return "resilience";
  if ("start_datetime" in row && "end_datetime" in row) return "workouts";
  if (record(row.contributors) && "deep_sleep" in row.contributors) return "scores";
}

export function ringJson(value: unknown, file: string, today: string) {
  const docs: Documents = {};
  const seen = new Set<string>();
  let count = 0;
  function collect(key: keyof Documents | undefined, data: unknown) {
    if (record(data) && "data" in data) {
      if (data.next_token) throw new Error("Export all pages before importing");
      data = data.data;
    }
    for (const item of Array.isArray(data) ? data : [data]) {
      if (!record(item) || ++count > 20000) throw new Error("Check Oura records");
      const collection = key ?? guess(item);
      if (!collection) throw new Error("Check collection name");
      // Two score rows for the same date are ambiguous. Sleep and workouts
      // may legitimately have more than one record and are reconciled below.
      const id = collection + "|" + String(item.day);
      if (collection !== "sleep" && collection !== "workouts" && seen.has(id)) throw new Error("Duplicate date");
      seen.add(id);
      (docs[collection] ??= []).push(item);
    }
  }
  if (record(value) && !("data" in value) && !("day" in value)) {
    for (const [name, data] of Object.entries(value)) {
      const key = ringCollection(name);
      if (key) collect(key, data);
    }
  } else collect(ringCollection(file), value);
  return ringNights(docs, "0001-01-01", today, "UTC", true);
}

/**
 * Row builders for the Lane 4 tables (workouts, hand-logged sleep, the Liquid Dynamic Nutrition
 * opt-in), split out of fixtures.ts so that file does not grow. Same contract as the builders
 * there: the row is returned, not inserted; parents are created with the admin client.
 */
import { randomUUID } from "node:crypto";
import { adminClient } from "../helpers/supabase";
import type { Fixture } from "./fixtures";

type Builder = (owner: string) => Promise<Fixture>;

async function source(owner: string): Promise<string> {
  const id = randomUUID();
  const { error } = await adminClient().from("health_sources")
    .insert({ id, user_id: owner, kind: "apple_healthkit", device_label: "tenancy" });
  if (error) throw new Error(`seed health_sources: ${error.message}`);
  return id;
}

export const healthFixtures: Record<string, Builder> = {
  // Owner select/insert/update; a row that names a source must name the owner's own.
  health_workouts: async (owner) => {
    const id = randomUUID();
    return { table: "health_workouts", row: { id, user_id: owner, source_id: await source(owner),
      vendor_workout_id: `tenancy-${id}`, modality: "strength",
      start_time: "2040-01-01T12:00:00Z", end_time: "2040-01-01T12:45:00Z", tz: "UTC" },
    match: { id }, touch: () => ({ rpe: 7 }) };
  },
  // Finished, so it never meets the one-live-session index of another probe.
  training_sessions: async (owner) => {
    const id = randomUUID();
    return { table: "training_sessions", row: { id, user_id: owner, kind: "lift", origin: "web", tz: "UTC",
      status: "finished", started_at: "2040-01-01T12:00:00Z", ended_at: "2040-01-01T12:45:00Z" },
    match: { user_id: owner, id }, touch: () => ({ rpe: 7 }) };
  },
  training_routines: async (owner) => {
    const id = randomUUID();
    return { table: "training_routines", row: { id, user_id: owner, name: "Upper A",
      exercises: ["Bench Press", "Row"], rev: 1 },
    match: { user_id: owner, id }, touch: () => ({ name: "Upper B", rev: 2 }) };
  },
  training_import_links: async (owner) => {
    const sessionId = randomUUID();
    const workoutId = randomUUID();
    const s = await adminClient().from("training_sessions").insert({ id: sessionId, user_id: owner, kind: "lift",
      origin: "web", tz: "UTC", status: "finished", started_at: "2040-01-01T12:00:00Z", ended_at: "2040-01-01T12:45:00Z" });
    if (s.error) throw new Error(`seed training_sessions: ${s.error.message}`);
    const w = await adminClient().from("health_workouts").insert({ id: workoutId, user_id: owner,
      source_id: await source(owner), vendor_workout_id: `tenancy-${workoutId}`, modality: "strength",
      start_time: "2040-01-01T12:00:00Z", end_time: "2040-01-01T12:45:00Z", tz: "UTC" });
    if (w.error) throw new Error(`seed health_workouts: ${w.error.message}`);
    return { table: "training_import_links", row: { user_id: owner, session_id: sessionId, workout_id: workoutId,
      status: "linked", request_id: `tenancy-${randomUUID()}` },
    match: { user_id: owner, session_id: sessionId, workout_id: workoutId }, touch: () => ({ status: "unlinked" }) };
  },
  training_import_link_requests: async (owner) => {
    const requestId = `tenancy-${randomUUID()}`;
    return { table: "training_import_link_requests", row: { user_id: owner, request_id: requestId,
      session_id: randomUUID(), workout_id: randomUUID(), action: "link" },
    match: { user_id: owner, request_id: requestId }, touch: () => ({ action: "unlink" }) };
  },
  workout_tracks: async (owner) => {
    const workoutId = randomUUID();
    const trackId = randomUUID();
    const start = "2040-01-01T12:00:00.000Z";
    const end = "2040-01-01T12:10:00.000Z";
    const w = await adminClient().from("health_workouts").insert({ id: workoutId, user_id: owner,
      source_id: await source(owner), vendor_workout_id: `tenancy-${workoutId}`, modality: "endurance",
      start_time: start, end_time: end, tz: "UTC" });
    if (w.error) throw new Error(`seed health_workouts: ${w.error.message}`);
    const track = { version: 1, source: "recorder", id: trackId, sport: "run", start, end, tz: "UTC",
      segments: [[{ lat: 0, lon: 0, at: start }, { lat: 0, lon: 0.001, at: end }]] };
    return { table: "workout_tracks", row: { user_id: owner, workout_id: workoutId, source: "recorder",
      id: trackId, start_time: start, track },
    match: { user_id: owner, workout_id: workoutId }, touch: () => ({ start_time: "2040-01-01T12:05:00.000Z" }) };
  },
  manual_sleep_logs: async (owner) => {
    const id = randomUUID();
    return { table: "manual_sleep_logs", row: { id, user_id: owner, local_date: "2040-01-02",
      start_time: "2040-01-01T23:00:00Z", end_time: "2040-01-02T07:00:00Z", duration_minutes: 480 },
    match: { id }, touch: () => ({ quality: 4 }) };
  },
  dynamic_nutrition_preferences: async (owner) => ({ table: "dynamic_nutrition_preferences",
    row: { user_id: owner, enabled: false }, match: { user_id: owner },
    touch: () => ({ mode: "gentle" }) }),
};

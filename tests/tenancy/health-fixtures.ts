import { randomUUID } from "node:crypto";
import { adminClient } from "../helpers/supabase";
import type { Fixture } from "./fixtures";

type Builder = (owner: string) => Promise<Fixture>;
const [START, END] = ["2040-01-01T12:00:00Z", "2040-01-01T12:45:00Z"];
const mk = (table: string, match: Record<string, unknown>, row: Record<string, unknown>, touch: Record<string, unknown>): Fixture =>
  ({ table, row: { ...match, ...row }, match, touch: () => touch });
const ins = async (table: string, row: Record<string, unknown>) => {
  const { error } = await adminClient().from(table).insert(row);
  if (error) throw new Error(`seed ${table}: ${error.message}`);
};
const source = async (owner: string) => {
  const id = randomUUID();
  await ins("health_sources", { id, user_id: owner, kind: "apple_healthkit", device_label: "tenancy" });
  return id;
};
const workoutRow = async (user_id: string, id: string, modality: string, start_time = START, end_time = END) => ({
  id, user_id, source_id: await source(user_id), vendor_workout_id: `tenancy-${id}`, modality, start_time, end_time, tz: "UTC", });
const sessionRow = (id: string, user_id: string) =>
  ({ id, user_id, kind: "lift", origin: "web", tz: "UTC", status: "finished", started_at: START, ended_at: END });

export const healthFixtures: Record<string, Builder> = {
  health_workouts: async (o) => {
    const id = randomUUID();
    return mk("health_workouts", { id }, await workoutRow(o, id, "strength"), { rpe: 7 });
  }, training_sessions: async (o) => {
    const id = randomUUID();
    return mk("training_sessions", { user_id: o, id }, sessionRow(id, o), { rpe: 7 });
  }, training_routines: async (o) => mk("training_routines", { user_id: o, id: randomUUID() },
    { name: "Upper A", exercises: ["Bench Press", "Row"], rev: 1 }, { name: "Upper B", rev: 2 }), health_routines: async (o) => mk("health_routines", { user_id: o }, { snapshot: { records: [] }, rev: 1 }, { snapshot: null, rev: 2 }),
 training_plans: async (o) => mk("training_plans", { user_id: o },
    { week: { start: "2040-01-02", count: 3, name: "Three days" }, rev: 1 }, { week: null, rev: 2 }), training_import_links: async (o) => {
    const [session_id, workout_id] = [randomUUID(), randomUUID()];
    await ins("training_sessions", sessionRow(session_id, o));
    await ins("health_workouts", await workoutRow(o, workout_id, "strength"));
    return mk("training_import_links", { user_id: o, session_id, workout_id },
      { status: "linked", request_id: `tenancy-${randomUUID()}` }, { status: "unlinked" });
  }, training_import_link_requests: async (o) => mk("training_import_link_requests",
    { user_id: o, request_id: `tenancy-${randomUUID()}` }, { session_id: randomUUID(), workout_id: randomUUID(), action: "link" },
    { action: "unlink" }), workout_tracks: async (o) => {
    const [start, end, id, workout_id] = ["2040-01-01T12:00:00.000Z", "2040-01-01T12:10:00.000Z", randomUUID(), randomUUID()];
    await ins("health_workouts", await workoutRow(o, workout_id, "endurance", start, end));
    const track = { version: 1, source: "recorder", id, sport: "run", start, end, tz: "UTC",
      segments: [[{ lat: 0, lon: 0, at: start }, { lat: 0, lon: 0.001, at: end }]] };
    return mk("workout_tracks", { user_id: o, workout_id }, { source: "recorder", id, start_time: start, track },
      { start_time: "2040-01-01T12:05:00.000Z" });
  }, manual_sleep_logs: async (o) => mk("manual_sleep_logs", { id: randomUUID() }, { user_id: o, local_date: "2040-01-02",
    start_time: "2040-01-01T23:00:00Z", end_time: "2040-01-02T07:00:00Z", duration_minutes: 480 }, { quality: 4 }),
  dynamic_nutrition_preferences: async (o) => mk("dynamic_nutrition_preferences", { user_id: o },
    { enabled: false }, { mode: "gentle" }), };

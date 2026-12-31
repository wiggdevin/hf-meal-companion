/** Canary for "Download all my data": the server role reads Community, chefs and feedback, so B's rows must never reach A's file. */
import "./local-only";
import { beforeEach, describe, expect, it } from "vitest";
import { EXPORT_TABLES } from "@/lib/server/export-tables";
import { HAS_DB, LOCAL_READY, authReq, localPair, resetRateLimits, runSql } from "./_admin-canary-helpers";
import { seed } from "./seed";
import manifest from "./table-ops.json";

const { GET } = await import("@/app/api/export/route");
const [PROFILE_A, PROFILE_B] = [crypto.randomUUID(), crypto.randomUUID()], [WORD_A, WORD_B] = [`canary_a_${PROFILE_A.slice(0, 8)}`, `canary_b_${PROFILE_B.slice(0, 8)}`];
/** One row in every Community, coach and chef table that the file reads, with the account's own canary word in it. */
const community = (user: string, profile: string, word: string, other: string) => `
  insert into social.posts (author_profile_id, kind, caption, tribe, spectrum_score) values ('${profile}', 'tip', '${word} post', 'sweet', 90);
  insert into social.comments (post_id, author_profile_id, body, spectrum_score)
    select id, '${profile}', '${word} comment', 90 from social.posts where author_profile_id in ('${profile}', '${other}');
  insert into social.messages (conversation_id, sender_profile_id, body, spectrum_score)
    select id, '${profile}', '${word} message', 90 from social.conversations order by created_at desc limit 1;
  insert into social.dm_preferences (profile_id) values ('${profile}');
  insert into social.profile_badges (public_profile_id, metric, label, display_value, window_label, as_of, consent_version)
    values ('${profile}', 'active_streak', '${word}', '3', 'week', '2026-12-01', 1);
  insert into social.circle_members (circle_id, public_profile_id) select id, '${profile}' from social.circles limit 1;
  with club as (insert into social.clubs (slug, name, focus, creator_profile_id)
      values ('${word.replaceAll("_", "-")}', '${word} club', 'running', '${profile}') returning id),
    joined as (insert into social.club_members (club_id, profile_id) select id, '${profile}' from club),
    event as (insert into social.club_events (club_id, title, place, starts_at, time_zone, created_by)
      select id, '${word} event', '${word} park', '2026-12-10T07:00Z', 'UTC', '${profile}' from club returning id),
    going as (insert into social.club_event_guests (event_id, profile_id) select id, '${profile}' from event),
    challenge as (insert into social.challenges (club_id, title, metric_kind, starts_on, ends_on, created_by)
      select id, '${word} challenge', 'sessions', '2026-12-01', '2026-12-31', '${profile}' from club returning id)
    insert into social.challenge_participants (challenge_id, profile_id) select id, '${profile}' from challenge;
  insert into social.moderation_reports (reporter_profile_id, target_kind, target_id, reason, detail)
    values ('${profile}', 'profile', '${other}', 'spam', '${word} report');
  insert into social.coach_notes (id, coach_id, day, title, seconds) values (gen_random_uuid(), '${user}', '2026-12-01', '${word} note', 9);
  with chef as (insert into social.chef_partners (user_id, details) values ('${user}', '{"legalName": "${word}"}') returning id),
    paper as (insert into social.chef_partner_checks (partner_id, kind, state) select id, 'identity', 'given' from chef)
    insert into social.chef_reports (user_id, partner_id, kind, detail) select '${user}', id, 'other', '${word} chef report' from chef;
  insert into health_samples (user_id, source_id, type, value, unit, start_time, end_time, tz)
    select user_id, id, 'body_mass', 70, 'kg', '2026-12-01T07:00Z', '2026-12-01T07:00Z', 'UTC' from health_sources where user_id = '${user}' limit 1;
  insert into feedback (user_id, message) values ('${user}', '${word} feedback');`;

describe.skipIf(!HAS_DB || !LOCAL_READY)("the file with all data of an account, on the real schema", () => {
  const c = localPair("export-all", { client: null }, async ({ a, b }) => {
    for (const { id } of [a, b]) for (const row of Object.values(manifest)) await seed(row.seed, id);
    runSql(`insert into social.profiles (public_profile_id, user_id, handle, display_name) values
      ('${PROFILE_A}', '${a.id}', '${WORD_A}', '${WORD_A}'), ('${PROFILE_B}', '${b.id}', '${WORD_B}', '${WORD_B}');
      insert into social.conversations default values;`);
    // More than two pages, and seven readings share each start time: a page must go on from the exact row.
    runSql(`insert into health_samples (user_id, source_id, type, value, unit, start_time, end_time, tz)
      select '${a.id}', (select id from health_sources where user_id = '${a.id}' limit 1), 'step_count', 1000 + n, 'count', t, t + n * interval '1 second', 'UTC'
      from generate_series(1, 2300) n, lateral (select timestamptz '2026-12-02' + n / 7 * interval '1 microsecond' as t) at`);
    runSql(community(a.id, PROFILE_A, WORD_A, PROFILE_B));
    runSql(community(b.id, PROFILE_B, WORD_B, PROFILE_A));
  }, () => { for (const { id } of [c.a, c.b]) runSql(`select public.delete_account('${id}')`); });
  beforeEach(resetRateLimits);
  it("holds every part of A, names no missing part, and has no canary, id or secret of B", async () => {
    const res = await GET(authReq(c.a, "/api/export?kind=all")), text = await res.text();
    const file = JSON.parse(text) as { data: Record<string, Record<string, unknown>[]>; missing: string[]; complete: boolean };
    expect([res.status, file.missing, file.complete]).toEqual([200, [], true]);
    for (const foreign of [c.b.id, PROFILE_B, WORD_B]) expect(text).not.toContain(foreign);
    expect(text.split(WORD_A).length).toBeGreaterThan(9);
    const steps = file.data["Health readings"].map((r) => r.value as number).filter((n) => n > 1000);
    expect([steps.length, new Set(steps).size]).toEqual([2300, 2300]);
    expect(EXPORT_TABLES.filter((t) => !file.data[t.name].length).map((t) => t.name)).toEqual([]);
  });
});

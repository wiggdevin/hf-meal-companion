import "./local-only";
import { describe, expect } from "vitest";
import { HAS_BRANCH, HAS_DB, purgeCanarySuite, runSql } from "./_admin-canary-helpers";
const { POST, GET } = await import("@/app/api/jobs/signal-purge/route");
describe.skipIf(!HAS_BRANCH || !HAS_DB)("signal purge job (canary)", () => {
  purgeCanarySuite({
    path: "/api/jobs/signal-purge", GET, POST,
    table: "food_signal_events", idCol: "client_event_id", days: [200, 181],
    label: "removes only events past 180 days, for every account, and keeps B's fresh canary",
    insert: (owner, days) => {
      const id = crypto.randomUUID();
      runSql(`insert into public.food_signal_events (user_id, client_event_id, slate_id, at, local_date, surface,
        kind, occasion, chosen_key, offered_keys, ranking_version, created_at)
        values ('${owner}', '${id}', gen_random_uuid(), now() - interval '${days} days',
        (now() - interval '${days} days')::date, 'plan_sheet', 'not_this', 'dinner',
        'food:canary-stew', '{food:canary-stew}', 'o2.1', now() - interval '${days} days')`);
      return id;
    },
    clear: (a, b) => runSql(`delete from public.food_signal_events where user_id in ('${a.id}', '${b.id}')`),
    checkBody: (body) => expect((body as { purged: number }).purged).toBeGreaterThanOrEqual(2),
  });
});

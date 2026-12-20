import "./local-only";
import { describe, expect } from "vitest";
import { HAS_BRANCH, HAS_DB, purgeCanarySuite, runSql } from "./_admin-canary-helpers";
const { POST, GET } = await import("@/app/api/jobs/onboarding-events-purge/route");
describe.skipIf(!HAS_BRANCH || !HAS_DB)("onboarding events purge job (canary)", () => {
  purgeCanarySuite({
    path: "/api/jobs/onboarding-events-purge", GET, POST,
    table: "onboarding_events", idCol: "client_event_id", days: [100, 91],
    label: "removes only events past 90 days, for every account, and keeps B's fresh canary",
    insert: (owner, days) => {
      const id = crypto.randomUUID();
      runSql(`insert into public.onboarding_events (user_id, client_event_id, at, flow_version, kind, step, created_at)
        values ('${owner}', '${id}', now() - interval '${days} days', 'onboarding_v2', 'step_entered',
        'facts', now() - interval '${days} days')`);
      return id;
    },
    clear: (a, b) => runSql(`delete from public.onboarding_events where user_id in ('${a.id}', '${b.id}')`),
    checkBody: (body) => expect((body as { purged: number }).purged).toBeGreaterThanOrEqual(2),
  });
});

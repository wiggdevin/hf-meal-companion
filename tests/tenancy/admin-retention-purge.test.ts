import "./local-only";
import { describe, expect } from "vitest";
import { HAS_BRANCH, HAS_DB, purgeCanarySuite, runSql } from "./_admin-canary-helpers";
const { POST, GET } = await import("@/app/api/jobs/retention-purge/route");
const TAG = `canary-${crypto.randomUUID().slice(0, 8)}`; let hold = "";
describe.skipIf(!HAS_BRANCH || !HAS_DB)("retention purge job (canary)", () => {
  purgeCanarySuite({
    path: "/api/jobs/retention-purge", GET, POST, table: "client_timings", idCol: "run_id", days: [120, 91],
    label: "removes old rows for every account and keeps B's fresh and held canaries",
    insert: (owner, days) => runSql(`insert into public.client_timings (user_id, run_id, path, step, ms, device, created_at)
      values ('${owner}', gen_random_uuid(), 'barcode', 'decode', 1, '${TAG}',
      now() - interval '${days} days') returning run_id`).split("\n")[0],
    clear: () => runSql(`delete from public.client_timings where device = '${TAG}';
      delete from public.ai_calls where purpose = '${TAG}';
      delete from public.ai_spend_reservations where id = ${hold ? `'${hold}'` : "null"};`),
    beforePost: (b) => {
      hold = runSql(`insert into public.ai_spend_reservations (user_id, day, amount_usd, expires_at)
        values ('${b.id}', current_date, 0, now() + interval '1 hour') returning id`).split("\n")[0];
      const held = runSql(`insert into public.ai_calls (user_id, purpose, provider, model_id, sdk_version,
        created_at, spend_reservation_id) values ('${b.id}', '${TAG}', 'test', 'm', '1',
        now() - interval '120 days', '${hold}') returning id`).split("\n")[0];
      return () => expect(runSql(`select count(*) from public.ai_calls where id = '${held}'`)).toBe("1");
    },
    checkBody: (body) => {
      const t = (body as { tables: Record<string, { purged: number; before: number | null }> }).tables.client_timings;
      expect(t.purged).toBeGreaterThanOrEqual(2); expect(typeof t.before).toBe("number");
    },
  });
});

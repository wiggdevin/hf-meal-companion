import "./local-only";
import { describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, cronEnv, cronReq, must, mustInsert, pair, userClient } from "./_admin-canary-helpers";
import { localTargets } from "./target-guard";
const { POST: backupJob } = await import("@/app/api/jobs/backup/route");
const CANARY = `canary-${crypto.randomUUID()}`, SECRET = `tenancy-${crypto.randomUUID()}`;
const DAY = new Date(Date.UTC(2001, 0, 1) + Math.floor(Math.random() * 365) * 86_400_000).toISOString().slice(0, 10);
const OBJECT = `meal-companion/${DAY}.json`;
let parts: string[] = [], created = false;
describe.skipIf(!HAS_BRANCH || !HAS_DB || !localTargets())("the backup dump is out of every user's reach", () => {
  const c = pair({ purge: true, unstub: true,
    setup: async ({ b }) => {
      await mustInsert("user_foods", { user_id: b.id, name: CANARY, kind: "custom" });
      const admin = adminClient();
      const [lease, listed, pass] = await Promise.all([
        must(admin.from("backup_runs").select("local_date").eq("local_date", DAY)),
        must(admin.storage.from("backups").list("meal-companion", { search: `${DAY}.json` })),
        must(admin.from("job_cursors").select("job").eq("job", "backup").eq("period", DAY)),
      ]);
      if ([lease.data, listed.data, pass.data].some((d) => (d ?? []).length > 0)) {
        throw new Error(`a backup lease or dump already exists for ${DAY}; refusing to run`);
      }
    },
    teardown: async () => {
      if (!created) return; const admin = adminClient();
      await admin.storage.from("backups").remove([OBJECT, ...parts]);
      await admin.from("backup_runs").delete().eq("local_date", DAY);
      await admin.from("job_cursors").delete().eq("job", "backup").eq("period", DAY);
    } });
  cronEnv(SECRET);
  it("a caller without the cron secret gets 401 and no dump", async () => {
    expect((await backupJob(cronReq("/api/jobs/backup", "wrong", "POST"))).status).toBe(401);
  });
  it("the dump holds B's canary, and signed-in A can neither download nor list it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${DAY}T12:00:00Z`) });
    const res = await backupJob(cronReq("/api/jobs/backup", SECRET)).finally(() => vi.useRealTimers());
    created = true; expect(res.status).toBe(200);
    const adminBucket = adminClient().storage.from("backups"), manifest = await adminBucket.download(OBJECT);
    expect(manifest.error).toBeNull(); parts = JSON.parse(await manifest.data!.text()).parts as string[];
    const texts = await Promise.all(parts.map(async (p) => {
      const part = await adminBucket.download(p); expect(part.error).toBeNull(); return part.data!.text();
    }));
    expect(texts.some((t) => t.includes(CANARY))).toBe(true);
    const bucket = (await userClient(c.a)).storage.from("backups");
    expect((await bucket.download(OBJECT)).data).toBeNull();
    for (const p of parts) expect((await bucket.download(p)).data).toBeNull();
    expect((await bucket.list("meal-companion")).data ?? []).toEqual([]);
    expect((await bucket.list(`meal-companion/${DAY}`)).data ?? []).toEqual([]);
  });
});

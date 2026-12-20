import { randomInt } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BACKUP_TABLES } from "@/lib/server/backup-tables";
import { HAS_BRANCH } from "../helpers/supabase";
import { cronReq } from "./_helpers";

// Real SQL reads, ordering, lease claim and completion; only uploaded bytes and rate limits are stubbed.
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => {}) }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });
describe.skipIf(!HAS_BRANCH)("backup route against the migrated isolated database", () => {
  it("reads every included table by keyset in primary-key order and completes its pass", async () => {
    const url = process.env.SUPABASE_TEST_URL!;
    expect(["127.0.0.1", "localhost", "[::1]"]).toContain(new URL(url).hostname);
    vi.stubEnv("SUPABASE_URL", url);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_TEST_SERVICE_ROLE_KEY!);
    vi.stubEnv("CRON_SECRET", "synthetic-backup-route-integration");
    const [{ adminClient }, { GET }] = await Promise.all([import("@/lib/server/admin"), import("@/app/api/jobs/backup/route")]);
    const db = adminClient();
    const instant = new Date(Date.UTC(2400, 0, 1) + randomInt(0, 365 * 500) * 86_400_000 + randomInt(0, 86_400_000));
    const date = instant.toISOString().slice(0, 10);
    const existing = await db.from("backup_runs").select("local_date").eq("local_date", date).maybeSingle();
    const cursor = await db.from("job_cursors").select("job").eq("job", "backup").eq("period", date).maybeSingle();
    expect([existing.error, existing.data], "Refuse to modify an existing backup run").toEqual([null, null]);
    expect([cursor.error, cursor.data], "Refuse to modify an existing backup pass").toEqual([null, null]);
    const uploaded = new Map<string, Buffer>(), storageFrom = db.storage.from.bind(db.storage);
    vi.spyOn(db.storage, "from").mockImplementation((bucket) => {
      expect(bucket).toBe("backups");
      const storage = storageFrom(bucket);
      vi.spyOn(storage, "upload").mockImplementation(async (path, body) => {
        expect(path.startsWith(`meal-companion/${date}`)).toBe(true);
        uploaded.set(path, typeof body === "string" ? Buffer.from(body)
          : Buffer.from(await new Response(body as ReadableStream).arrayBuffer()));
        return { data: { id: "synthetic-upload", path, fullPath: `${bucket}/${path}` }, error: null };
      });
      return storage;
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(instant);
    try {
      const res = await GET(cronReq("http://localhost/api/jobs/backup", "GET", "synthetic-backup-route-integration"));
      const result = await res.json();
      const recorded = await db.from("backup_runs").select("status, bytes, error").eq("local_date", date).single();
      expect(recorded.error).toBeNull();
      expect(res.status, String(recorded.data?.error ?? result.error ?? "")).toBe(200);
      const manifest = JSON.parse(uploaded.get(`meal-companion/${date}.json`)!.toString("utf8"));
      const parts = (manifest.parts as string[]).map((p) => uploaded.get(p)!);
      expect([manifest.format, recorded.data]).toEqual(["user-table-export-v2",
        expect.objectContaining({ status: "ok", error: null, bytes: parts.reduce((s, p) => s + p.length, 0) })]);
      expect([...new Set(parts.flatMap((p) => Object.keys(JSON.parse(p.toString("utf8")).tables)))])
        .toEqual(BACKUP_TABLES.map((t) => t.name));
    } finally {
      expect([(await db.from("backup_runs").delete().eq("local_date", date)).error,
        (await db.from("job_cursors").delete().eq("job", "backup").eq("period", date)).error]).toEqual([null, null]);
    }
  }, 60_000);
});

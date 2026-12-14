/**
 * GET/POST /api/prototype/routines: account-scoped saved workout routines in local development only.
 * Runs the real route handlers and server store over a strict PostgREST stand-in that enforces the
 * `(user_id, id)` primary key and applies only the filters each query actually sends, so a missing
 * account or revision filter fails here. Postgres RLS and DDL live in prototype-routines-db.test.ts.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import {
  MAX_EXERCISE_NAME_LENGTH,
  MAX_ROUTINE_EXERCISES,
  MAX_ROUTINE_NAME_LENGTH,
  MAX_ROUTINE_REQUEST_BYTES,
  type PrototypeRoutine,
} from "@/lib/server/prototype-routines";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type DbRow = Record<string, unknown>;

let rows: DbRow[];
let failing: { method?: string; code: string } | null;
let requests: { method: string; table: string; params: URLSearchParams }[];
const getClaims = vi.fn();

const comparable = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) : String(v));

function matches(row: DbRow, column: string, filter: string): boolean {
  const [, op, wanted] = /^(\w+)\.(.*)$/.exec(filter) ?? [];
  const held = row[column] ?? null;
  if (op === "eq") return held !== null && comparable(held) === comparable(wanted);
  throw new Error(`no stand-in for ${column}=${filter}`);
}

function project(row: DbRow, select: string | null): DbRow {
  if (!select || select === "*") return { ...row };
  const cols = select.split(",").map((c) => c.trim()).filter(Boolean);
  return Object.fromEntries(cols.map((c) => [c, row[c]]));
}

async function answer(url: URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const table = url.pathname.split("/").at(-1)!;
  requests.push({ method, table, params: url.searchParams });

  if (failing && (!failing.method || failing.method === method)) {
    return Response.json({ code: failing.code, message: "secret database detail" }, { status: 400 });
  }
  if (table !== "prototype_routines") {
    return Response.json({ code: "PGRST205", message: `unknown table ${table}` }, { status: 404 });
  }

  const headers = new Headers(init?.headers);
  const single = headers.get("accept")?.includes("vnd.pgrst.object") ?? false;
  const select = url.searchParams.get("select");

  if (method === "POST") {
    const body = JSON.parse(String(init?.body ?? "{}")) as DbRow;
    const items = Array.isArray(body) ? body : [body];
    const inserted: DbRow[] = [];
    for (const item of items) {
      if (rows.some((r) => r.user_id === item.user_id && r.id === item.id)) {
        return Response.json(
          { code: "23505", message: "duplicate key value violates unique constraint" },
          { status: 409 },
        );
      }
      const stored: DbRow = {
        ...item,
        exercises: Array.isArray(item.exercises) ? [...item.exercises] : item.exercises,
      };
      rows.push(stored);
      inserted.push(project(stored, select));
    }
    return Response.json(single ? inserted[0] : inserted, { status: 201 });
  }

  const reserved = ["select", "order", "limit", "offset"];
  const filters = [...url.searchParams.entries()].filter(([k]) => !reserved.includes(k));

  if (method === "PATCH") {
    const patch = JSON.parse(String(init?.body ?? "{}")) as DbRow;
    const updated: DbRow[] = [];
    for (const row of rows) {
      if (filters.every(([col, expr]) => matches(row, col, expr))) {
        Object.assign(row, {
          ...patch,
          ...(Array.isArray(patch.exercises) ? { exercises: [...patch.exercises] } : {}),
        });
        updated.push(project(row, select));
      }
    }
    if (single) {
      if (updated.length === 0) {
        return Response.json({ code: "PGRST116", message: "The result contains 0 rows" }, { status: 406 });
      }
      return Response.json(updated[0]);
    }
    return Response.json(updated);
  }

  let matched = rows.filter((row) => filters.every(([col, expr]) => matches(row, col, expr)));
  for (const key of (url.searchParams.get("order") ?? "").split(",").filter(Boolean).reverse()) {
    const [column, way] = key.split(".");
    matched = [...matched].sort((a, b) => {
      const [x, y] = [comparable(a[column]), comparable(b[column])];
      return (x < y ? -1 : x > y ? 1 : 0) * (way === "desc" ? -1 : 1);
    });
  }
  const range = headers.get("range");
  const from = range ? Number(range.split("-")[0]) : Number(url.searchParams.get("offset") ?? 0);
  const to = range ? Number(range.split("-")[1]) : from + Math.min(1000, Number(url.searchParams.get("limit") ?? 1000)) - 1;
  const page = matched.slice(from, Math.min(to + 1, from + 1000)).map((r) => project(r, select));

  if (single) {
    if (page.length === 0) {
      return Response.json({ code: "PGRST116", message: "The result contains 0 rows" }, { status: 406 });
    }
    return Response.json(page[0]);
  }
  return Response.json(page);
}

function makeClient() {
  const db = createClient("https://example.test", "fixture", {
    global: { fetch: async (url, init) => answer(new URL(String(url)), init) },
  });
  db.auth.getClaims = getClaims;
  return db;
}

vi.mock("@/lib/supabase/server", async (original) => ({
  ...(await original<object>()),
  createRequestClient: () => makeClient(),
}));

const { GET, POST } = await import("@/app/api/prototype/routines/route");

const signedInAs = (user: string) => getClaims.mockResolvedValue({ data: { claims: { sub: user } }, error: null });

function get(headers: Record<string, string> = { [ACCOUNT_HEADER]: A }) {
  return GET(new Request("https://app.test/api/prototype/routines", { headers }));
}

function post(body: unknown, headers: Record<string, string> = { [ACCOUNT_HEADER]: A }) {
  return POST(
    new Request("https://app.test/api/prototype/routines", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

async function listAs(user = A): Promise<PrototypeRoutine[]> {
  signedInAs(user);
  const res = await get({ [ACCOUNT_HEADER]: user });
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  return ((await res.json()) as { routines: PrototypeRoutine[] }).routines;
}

async function saveAs(user: string, payload: Record<string, unknown>): Promise<PrototypeRoutine> {
  signedInAs(user);
  const res = await post(payload, { [ACCOUNT_HEADER]: user });
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  return ((await res.json()) as { routine: PrototypeRoutine }).routine;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  setRateLimitStore(memoryRateLimitStore());
  rows = [];
  failing = null;
  requests = [];
  signedInAs(A);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setRateLimitStore(null);
  resetRateLimits();
});

describe("gates and auth", () => {
  it.each([
    ["no session", { sub: undefined }, { [ACCOUNT_HEADER]: A }, 401, "unauthorized"],
    ["no account header", { sub: A }, {}, 401, "account_header_required"],
    ["another account's header", { sub: B }, { [ACCOUNT_HEADER]: A }, 409, "account_mismatch"],
  ])("GET and POST refuse %s before any DB access", async (_label, claims, headers, status, error) => {
    getClaims.mockResolvedValue({ data: { claims }, error: null });
    const g = await get(headers as Record<string, string>);
    expect([g.status, (await g.json()).error]).toEqual([status, error]);
    expect(g.headers.get("cache-control")).toBe("no-store");

    const p = await post(
      { id: randomUUID(), baseRev: 0, name: "Push", exercises: ["Bench Press"] },
      headers as Record<string, string>,
    );
    expect([p.status, (await p.json()).error]).toEqual([status, error]);
    expect(p.headers.get("cache-control")).toBe("no-store");
    expect(requests).toEqual([]);
  });

  it.each([
    ["production", "", ""],
    ["test", "", ""],
    ["development", "1", ""],
    ["development", "", "preview"],
  ])("GET and POST return 404 under NODE_ENV=%s VERCEL=%s VERCEL_ENV=%s", async (node, vercel, vercelEnv) => {
    vi.stubEnv("NODE_ENV", node);
    vi.stubEnv("VERCEL", vercel);
    vi.stubEnv("VERCEL_ENV", vercelEnv);

    const g = await get();
    expect([g.status, (await g.json()).error]).toEqual([404, "not_found"]);
    expect(g.headers.get("cache-control")).toBe("no-store");

    const p = await post({ id: randomUUID(), baseRev: 0, name: "Push", exercises: ["Bench Press"] });
    expect([p.status, (await p.json()).error]).toEqual([404, "not_found"]);
    expect(p.headers.get("cache-control")).toBe("no-store");
    expect(requests).toEqual([]);
  });
});

describe("create, edit, revision CAS and idempotency", () => {
  it("creates, trims, normalizes UUID, returns exact contract shape, and lists in order", async () => {
    expect(await listAs(A)).toEqual([]);

    const upperId = randomUUID().toUpperCase();
    const created = await saveAs(A, {
      id: upperId,
      baseRev: 0,
      name: "  Upper A  ",
      exercises: ["  Bench Press ", "  Barbell Row  "],
    });
    expect(created).toEqual({
      id: upperId.toLowerCase(),
      rev: 1,
      name: "Upper A",
      exercises: ["Bench Press", "Barbell Row"],
    });
    expect(Object.keys(created).sort()).toEqual(["exercises", "id", "name", "rev"]);
    expect(await listAs(A)).toEqual([created]);
  });

  it("treats identical create and edit retries as safe idempotent replays with no duplicates", async () => {
    const id = randomUUID();
    const first = await saveAs(A, {
      id,
      baseRev: 0,
      name: "Push",
      exercises: ["Bench Press", "Dip"],
    });
    expect(first.rev).toBe(1);

    // Retry create with untrimmed whitespace and uppercase UUID — normalized content is identical.
    const retriedCreate = await saveAs(A, {
      id: id.toUpperCase(),
      baseRev: 0,
      name: "  Push  ",
      exercises: [" Bench Press", "Dip "],
    });
    expect(retriedCreate).toEqual(first);
    expect(await listAs(A)).toEqual([first]);

    // CAS edit from rev 1 -> rev 2.
    const edited = await saveAs(A, {
      id,
      baseRev: 1,
      name: "Push Heavy",
      exercises: ["Bench Press", "Overhead Press", "Dip"],
    });
    expect(edited).toEqual({
      id,
      rev: 2,
      name: "Push Heavy",
      exercises: ["Bench Press", "Overhead Press", "Dip"],
    });

    // Retry the exact same edit (baseRev 1) -> returns rev 2 without incrementing again.
    const retriedEdit = await saveAs(A, {
      id,
      baseRev: 1,
      name: "Push Heavy",
      exercises: ["Bench Press", "Overhead Press", "Dip"],
    });
    expect(retriedEdit).toEqual(edited);
    expect(await listAs(A)).toEqual([edited]);
    expect(rows).toHaveLength(1);
  });

  it("rejects stale creates, stale edits, reordered conflicts, and missing-row edits with 409 stale", async () => {
    const id = randomUUID();
    await saveAs(A, { id, baseRev: 0, name: "Pull", exercises: ["Row", "Pull-up"] });

    // Duplicate create with different name or exercise order -> 409 stale.
    const dupDiffName = await post({ id, baseRev: 0, name: "Pull B", exercises: ["Row", "Pull-up"] });
    expect([dupDiffName.status, (await dupDiffName.json()).error]).toEqual([409, "stale"]);
    expect(dupDiffName.headers.get("cache-control")).toBe("no-store");

    const dupDiffOrder = await post({ id, baseRev: 0, name: "Pull", exercises: ["Pull-up", "Row"] });
    expect([dupDiffOrder.status, (await dupDiffOrder.json()).error]).toEqual([409, "stale"]);

    // Advance to rev 2.
    await saveAs(A, { id, baseRev: 1, name: "Pull", exercises: ["Row", "Pull-up", "Curl"] });

    // Stale edit from rev 1 with different content -> 409 stale.
    const staleEdit = await post({ id, baseRev: 1, name: "Pull", exercises: ["Row"] });
    expect([staleEdit.status, (await staleEdit.json()).error]).toEqual([409, "stale"]);

    // Late create retry after routine already moved to rev 2 -> 409 stale even if content reverted later.
    await saveAs(A, { id, baseRev: 2, name: "Pull", exercises: ["Row", "Pull-up"] });
    const oldCreate = await post({ id, baseRev: 0, name: "Pull", exercises: ["Row", "Pull-up"] });
    expect([oldCreate.status, (await oldCreate.json()).error]).toEqual([409, "stale"]);

    // Base rev ahead of server -> 409 stale.
    const futureBase = await post({ id, baseRev: 9, name: "Pull", exercises: ["Row"] });
    expect([futureBase.status, (await futureBase.json()).error]).toEqual([409, "stale"]);

    // Edit of nonexistent routine -> 409 stale.
    const missing = await post({ id: randomUUID(), baseRev: 1, name: "Ghost", exercises: ["Squat"] });
    expect([missing.status, (await missing.json()).error]).toEqual([409, "stale"]);
  });

  it("pages past PostgREST's 1,000-row cap on GET", async () => {
    const baseTime = Date.parse("2026-12-01T00:00:00.000Z");
    for (let i = 0; i < 1005; i += 1) {
      const ts = new Date(baseTime + i * 1000).toISOString();
      rows.push({
        user_id: A,
        id: randomUUID(),
        name: `Routine ${i}`,
        exercises: ["Squat"],
        rev: 1,
        created_at: ts,
        updated_at: ts,
      });
    }
    const list = await listAs(A);
    expect(list).toHaveLength(1005);
    expect(list[0].name).toBe("Routine 0");
    expect(list[1004].name).toBe("Routine 1004");
  });
});

describe("account isolation", () => {
  it("scopes every query to the caller's user_id and prevents cross-account reads or overwrites", async () => {
    const sharedId = randomUUID();
    const aRoutine = await saveAs(A, {
      id: sharedId,
      baseRev: 0,
      name: "A Upper",
      exercises: ["Bench Press"],
    });

    // B sees nothing and cannot CAS-edit A's routine.
    expect(await listAs(B)).toEqual([]);
    signedInAs(B);
    const hijack = await post(
      { id: sharedId, baseRev: 1, name: "Hijacked", exercises: ["Deadlift"] },
      { [ACCOUNT_HEADER]: B },
    );
    expect([hijack.status, (await hijack.json()).error]).toEqual([409, "stale"]);

    // B creating its own routine with the same UUID does not collide with or alter A's row.
    const bRoutine = await saveAs(B, {
      id: sharedId,
      baseRev: 0,
      name: "B Lower",
      exercises: ["Squat"],
    });
    expect(bRoutine).toEqual({ id: sharedId, rev: 1, name: "B Lower", exercises: ["Squat"] });

    expect(await listAs(A)).toEqual([aRoutine]);
    expect(await listAs(B)).toEqual([bRoutine]);

    for (const req of requests) {
      if (req.method !== "POST") {
        expect(req.params.get("user_id"), `${req.method} ${req.table}`).toMatch(/^eq\./);
      }
    }
  });
});

describe("validation, limits and errors", () => {
  const valid = () => ({
    id: randomUUID(),
    baseRev: 0,
    name: "Full Body",
    exercises: ["Squat", "Bench Press"],
  });

  it("accepts boundary lengths after trimming (60-char name, 12 exercises of 120 chars)", async () => {
    const exercises = Array.from(
      { length: MAX_ROUTINE_EXERCISES },
      (_, i) => `  ${`E${i}_`.padEnd(MAX_EXERCISE_NAME_LENGTH, "x")}  `,
    );
    const saved = await saveAs(A, {
      id: randomUUID(),
      baseRev: 0,
      name: `  ${"N".repeat(MAX_ROUTINE_NAME_LENGTH)}  `,
      exercises,
    });
    expect(saved.name).toHaveLength(MAX_ROUTINE_NAME_LENGTH);
    expect(saved.exercises).toHaveLength(MAX_ROUTINE_EXERCISES);
    expect(saved.exercises.every((e) => e.length === MAX_EXERCISE_NAME_LENGTH)).toBe(true);
  });

  it.each([
    ["malformed JSON", "{bad json"],
    ["non-object JSON", "[]"],
    ["unknown extra field", { ...valid(), extra: true }],
    ["invalid UUID", { ...valid(), id: "not-a-uuid" }],
    ["negative baseRev", { ...valid(), baseRev: -1 }],
    ["fractional baseRev", { ...valid(), baseRev: 1.5 }],
    ["string baseRev", { ...valid(), baseRev: "0" }],
    ["overflow baseRev", { ...valid(), baseRev: 2_147_483_647 }],
    ["empty name", { ...valid(), name: "" }],
    ["blank name", { ...valid(), name: "   \t\n  " }],
    ["name over 60 trimmed chars", { ...valid(), name: "a".repeat(61) }],
    ["NUL in name", { ...valid(), name: "Push\0Day" }],
    ["unpaired surrogate in name", { ...valid(), name: "Push\uD800Day" }],
    ["empty exercises", { ...valid(), exercises: [] }],
    [
      "more than 12 exercises",
      { ...valid(), exercises: Array.from({ length: 13 }, (_, i) => `Exercise ${i}`) },
    ],
    ["blank exercise", { ...valid(), exercises: ["Squat", "   "] }],
    ["exercise over 120 trimmed chars", { ...valid(), exercises: ["x".repeat(121)] }],
    ["NUL in exercise", { ...valid(), exercises: ["Row\0Bar"] }],
    ["duplicate exercises exact", { ...valid(), exercises: ["Squat", "Squat"] }],
    ["duplicate exercises case-insensitive", { ...valid(), exercises: ["Bench Press", "bench press"] }],
    ["duplicate exercises with surrounding whitespace", { ...valid(), exercises: ["  Row ", "ROW"] }],
    ["duplicate exercises with internal whitespace", { ...valid(), exercises: ["Bench  Press", "bench press"] }],
  ])("rejects %s with 400 bad_request and no DB calls", async (_label, payload) => {
    const res = await post(payload);
    expect([res.status, (await res.json()).error]).toEqual([400, "bad_request"]);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(requests).toEqual([]);
  });

  it("rejects oversized request bodies (both declared and actual) with 413 too_large", async () => {
    const huge = JSON.stringify({ ...valid(), name: "a".repeat(MAX_ROUTINE_REQUEST_BYTES + 100) });
    const res = await post(huge);
    expect([res.status, (await res.json()).error]).toEqual([413, "too_large"]);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const declared = await post(JSON.stringify(valid()), {
      [ACCOUNT_HEADER]: A,
      "content-length": String(MAX_ROUTINE_REQUEST_BYTES + 1),
    });
    expect([declared.status, (await declared.json()).error]).toEqual([413, "too_large"]);
    expect(requests).toEqual([]);
  });

  it.each([
    ["PGRST205", 503, "unavailable"],
    ["42P01", 503, "unavailable"],
    ["XX000", 500, "internal"],
  ])("maps DB error %s to %i %s without leaking details", async (code, status, error) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    failing = { code };

    const g = await get();
    const gText = await g.text();
    expect([g.status, JSON.parse(gText).error]).toEqual([status, error]);
    expect(gText).not.toContain("secret database detail");
    expect(g.headers.get("cache-control")).toBe("no-store");

    const p = await post(valid());
    const pText = await p.text();
    expect([p.status, JSON.parse(pText).error]).toEqual([status, error]);
    expect(pText).not.toContain("secret database detail");
    expect(p.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 409 routine_unreadable if a stored row is malformed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rows.push({
      user_id: A,
      id: randomUUID(),
      name: "Broken",
      exercises: [],
      rev: 1,
      created_at: "2026-12-01T00:00:00.000Z",
      updated_at: "2026-12-01T00:00:00.000Z",
    });
    const res = await get();
    expect([res.status, (await res.json()).error]).toEqual([409, "routine_unreadable"]);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("enforces separate per-user rate limits on GET (120/min) and POST (60/min)", async () => {
    for (let i = 0; i < 60; i += 1) {
      expect((await post("{bad")).status).toBe(400);
    }
    const postLimited = await post(valid());
    expect(postLimited.status).toBe(429);
    expect(postLimited.headers.get("cache-control")).toBe("no-store");

    // GET uses its own read bucket and still succeeds until 120 reads.
    for (let i = 0; i < 120; i += 1) {
      expect((await get()).status).toBe(200);
    }
    const getLimited = await get();
    expect(getLimited.status).toBe(429);
    expect(getLimited.headers.get("cache-control")).toBe("no-store");
  });
});

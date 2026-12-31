import { NextRequest } from "next/server";

export type Row = Record<string, unknown>;
export type DbRole = "user" | "admin";
export type DbMode = "select" | "insert" | "upsert" | "update" | "delete";
export type DbResult = { data: unknown; error: { code?: string; message: string } | null };

export type Filter =
  | { kind: "eq" | "neq" | "gte" | "lte" | "lt" | "gt" | "ilike"; col: string; val: unknown }
  | { kind: "in"; col: string; val: unknown[] }
  | { kind: "is"; col: string; val: unknown }
  | { kind: "not"; col: string; op: string; val: unknown }
  | { kind: "or"; expr: string };

export const DEFAULT_CIRCLES: Row[] = [
  { id: "c-sugar", slug: "sugar", name: "Sugar", tribe: "sweet", city: null, description: "Sweet tribe" },
  { id: "c-salt", slug: "salt", name: "Salt", tribe: "salty", city: null, description: "Salty tribe" },
  { id: "c-under8", slug: "under-8-meals", name: "Under $8 Meals", tribe: null, city: null, description: "Budget meals" },
  { id: "c-la", slug: "la-lunches", name: "LA Lunches", tribe: null, city: "Los Angeles", description: "LA crowd" },
];

const AUTO_ID_TABLES = new Set([
  "social.posts", "social.comments", "social.messages", "social.conversations",
  "social.clubs", "social.challenges", "social.moderation_reports",
  "public.recipes", "public.recipe_revisions",
]);

const BASE_TABLES = [
  "public.social_accounts", "public.social_metric_consents", "public.user_settings",
  "public.user_dietary_profiles", "public.constraint_profiles", "public.log_entries",
  "public.log_items", "public.weigh_ins", "public.care_accolades", "public.media_objects",
  "public.user_price_quotes", "public.food_refs", "public.catalog_foods",
  "public.catalog_food_revisions", "public.food_allergen_evidence", "public.user_foods",
  "public.health_workouts", "public.food_membership_revisions", "public.account_rules_clock",
  "public.recipes", "public.recipe_revisions", "public.recipe_items", "public.change_log",
  "social.profiles", "social.circle_members", "social.profile_badges", "social.posts",
  "social.follows", "social.post_reactions", "social.comments", "social.blocks",
  "social.conversations", "social.conversation_members", "social.messages",
  "social.feed_events", "social.moderation_audit", "social.clubs", "social.club_members",
  "social.challenges", "social.challenge_participants", "social.dm_preferences",
  "social.moderation_reports", "social.report_texts",
];

export function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter(Boolean);
}

export function likeToRegex(given: string): RegExp {
  // PostgREST turns every * into %, also one behind a backslash.
  const pattern = given.replace(/\*/g, "%");
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\" && i + 1 < pattern.length) {
      i += 1;
      out += pattern[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    } else if (ch === "%") out += ".*";
    else if (ch === "_") out += ".";
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${out}$`, "is");
}

export function evalSimpleCond(row: Row, expr: string): boolean {
  if (expr.startsWith("and(") && expr.endsWith(")")) {
    return splitTopLevelCommas(expr.slice(4, -1)).every((sub) => evalSimpleCond(row, sub));
  }
  const m = /^([^.]+)\.(eq|ilike|is)\.(.*)$/.exec(expr);
  if (!m) return false;
  const [, col, op, val] = m;
  if (op === "eq") return String(row[col]) === val;
  if (op === "ilike") return likeToRegex(val).test(String(row[col] ?? ""));
  return val === "null" ? row[col] === null || row[col] === undefined : String(row[col]) === val;
}

export function matchesFilters(row: Row, filters: Filter[]): boolean {
  for (const f of filters) {
    if (f.kind === "or") {
      if (!splitTopLevelCommas(f.expr).some((b) => evalSimpleCond(row, b))) return false;
      continue;
    }
    const v = row[f.col];
    if (f.kind === "eq" && v !== f.val) return false;
    if (f.kind === "neq" && v === f.val) return false;
    if (f.kind === "in" && !f.val.includes(v)) return false;
    if (f.kind === "is" && (f.val === null ? v !== null && v !== undefined : v !== f.val)) return false;
    if (f.kind === "not" && f.op === "is" && f.val === null && (v === null || v === undefined)) return false;
    if (f.kind === "ilike" && !likeToRegex(String(f.val ?? "")).test(String(v ?? ""))) return false;
    if (f.kind === "lte" && typeof f.val === "number") {
      if (typeof v !== "number" || v > f.val) return false;
      continue;
    }
    if (f.kind === "gte" && !(String(v ?? "") >= String(f.val))) return false;
    if (f.kind === "lte" && !(String(v ?? "") <= String(f.val))) return false;
    if (f.kind === "gt" && !(String(v ?? "") > String(f.val))) return false;
    if (f.kind === "lt") {
      const sv = String(v ?? "");
      const fv = String(f.val ?? "");
      const isIso = /^\d{4}-\d{2}-\d{2}T/.test(sv) && /^\d{4}-\d{2}-\d{2}T/.test(fv);
      if (isIso ? !(Date.parse(sv) < Date.parse(fv)) : !(sv < fv)) return false;
    }
  }
  return true;
}

export type QueryInfo = { role: DbRole; mode: DbMode; key: string; filters: Filter[]; payload: unknown };
export type MockDbOptions = {
  circles?: Row[];
  unorderedRotate?: boolean;
  attachLogItems?: boolean;
  uniqueIdTables?: string[];
  extraTables?: Record<string, Row[]>;
  /** Nutrition of a food ref per 100 g, for the recipe numbers that the database computes on a save. */
  per100g?: (foodRefId: string) => { protein: number; carbs: number; fat: number } | null | undefined;
  /** Runs after a recipe create. In the database it adds a food for the recipe, which moves both rules clocks. */
  onRecipeSaved?: () => void;
};

export function createMockDb(opts: MockDbOptions = {}) {
  const tables: Record<string, Row[]> = {};
  for (const name of BASE_TABLES) tables[name] = [];
  tables["social.circles"] = (opts.circles ?? DEFAULT_CIRCLES).map((r) => ({ ...r }));
  for (const [k, v] of Object.entries(opts.extraTables ?? {})) tables[k] = v.map((r) => ({ ...r }));

  const buckets: Record<string, Set<string>> = { media: new Set(), "social-media": new Set() };
  const bucketCreatedAt = new Map<string, string>();
  const storageFiles = new Map<string, string>();
  const failOps = new Set<string>();
  const failRemoveBuckets = new Set<string>();
  /** Storage calls that fail the next time: "move", "download", "upload" or "remove". */
  const failStorage = new Set<string>();
  const failListPrefixes = new Set<string>();
  const missingBuckets = new Set<string>();
  const signedMediaPaths: string[] = [];
  const removedPaths: string[] = [];
  const uploads: Array<{ path: string; contentType?: string }> = [];
  const rpcCalls: string[] = [];
  const uniqueIds = new Set(opts.uniqueIdTables ?? []);
  const updateCalls: Array<{ key: string; filters: Filter[]; patch: Row; matched: number }> = [];
  let adminSocialAccountsReads = 0;
  let totalQueries = 0;
  let onQuery: ((info: QueryInfo) => DbResult | void) | null = null;

  function makeBuilder(schema: string, table: string, role: DbRole) {
    const key = `${schema}.${table}`;
    const filters: Filter[] = [];
    let mode: DbMode = "select";
    let payload: unknown = null;
    let onConflict = "", columns: string[] | null = null;
    const orders: Array<{ col: string; asc: boolean }> = [];
    let limitN: number | null = null;
    let rangeBounds: [number, number] | null = null;

    const execute = async (singleMode: "many" | "single" | "maybe"): Promise<DbResult> => {
      totalQueries += 1;
      if (role === "admin" && mode === "select" && key === "public.social_accounts") {
        adminSocialAccountsReads += 1;
      }
      const hookRes = onQuery?.({ role, mode, key, filters, payload });
      if (hookRes) return hookRes;
      if (failOps.has(`${role}:${mode}:${key}`) || failOps.has(`${mode}:${key}`) || failOps.has(`any:${mode}:${key}`)) {
        return { data: null, error: { message: `Simulated ${mode} failure on ${key}` } };
      }

      const store = tables[key] ?? (tables[key] = []);
      let outRows: Row[] = [];
      const nowIso = new Date().toISOString();

      if (mode === "select") {
        outRows = store.filter((r) => matchesFilters(r, filters)).map((r) => ({ ...r }));
        if (opts.attachLogItems && key === "public.log_entries") {
          for (const row of outRows) {
            row.log_items = (tables["public.log_items"] ?? []).filter((li) => li.log_entry_id === row.id);
          }
        }
      } else if (mode === "insert") {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const next: Row = { created_at: nowIso, updated_at: nowIso, ...((item ?? {}) as Row) };
          if (uniqueIds.has(key) && next.id && store.some((r) => r.id === next.id)) {
            return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          }
          if (!next.id && AUTO_ID_TABLES.has(key)) next.id = crypto.randomUUID();
          store.push(next);
          outRows.push({ ...next });
        }
      } else if (mode === "upsert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const cols = onConflict ? onConflict.split(",").map((s) => s.trim()) : ["id"];
        for (const item of items) {
          const obj = (item ?? {}) as Row;
          const idx = store.findIndex((r) => cols.every((c) => obj[c] !== undefined && r[c] === obj[c]));
          if (idx >= 0) {
            store[idx] = { ...store[idx], ...obj };
            outRows.push({ ...store[idx] });
          } else {
            const next: Row = { created_at: nowIso, updated_at: nowIso, ...(key === "social.challenge_participants" && { shares_count: false, shares_key: crypto.randomUUID() }), ...obj };
            store.push(next);
            outRows.push({ ...next });
          }
        }
      } else if (mode === "update") {
        const patch = (payload ?? {}) as Row;
        for (let i = 0; i < store.length; i += 1) {
          if (matchesFilters(store[i], filters)) {
            store[i] = { ...store[i], ...patch };
            outRows.push({ ...store[i] });
          }
        }
        updateCalls.push({ key, filters: [...filters], patch: { ...patch }, matched: outRows.length });
      } else if (mode === "delete") {
        const kept: Row[] = [];
        for (const row of store) {
          if (matchesFilters(row, filters)) outRows.push({ ...row });
          else kept.push(row);
        }
        tables[key] = kept;
      }

      if (orders.length > 0) {
        outRows.sort((a, b) => {
          for (const { col, asc } of orders) {
            const cmp = String(a[col] ?? "").localeCompare(String(b[col] ?? ""));
            if (cmp !== 0) return asc ? cmp : -cmp;
          }
          return 0;
        });
      }
      if (rangeBounds) {
        if (opts.unorderedRotate && orders.length === 0) {
          outRows = [...outRows.slice(rangeBounds[0]), ...outRows.slice(0, rangeBounds[0])];
        }
        outRows = outRows.slice(rangeBounds[0], rangeBounds[1] + 1);
      } else if (limitN !== null) {
        outRows = outRows.slice(0, limitN);
      }

      const named = columns;
      if (named) outRows = outRows.map((r) => Object.fromEntries(named.filter((c) => c in r).map((c) => [c, r[c]])));

      if (singleMode === "single") {
        return outRows[0] ? { data: outRows[0], error: null } : { data: null, error: { message: "Row not found" } };
      }
      if (singleMode === "maybe") return { data: outRows[0] ?? null, error: null };
      return { data: outRows, error: null, count: outRows.length } as DbResult;
    };

    const push = (f: Filter) => { filters.push(f); return builder; };
    const builder: Record<string, unknown> = {
      // Like the database, a read gives the columns that it names. A list with an embedded table is not taken apart.
      select: (cols?: string) => { columns = cols && /^[\w, ]+$/.test(cols) ? cols.split(",").map((c) => c.trim()) : null; return builder; },
      insert: (val: unknown) => { mode = "insert"; payload = val; return builder; },
      upsert: (val: unknown, uOpts?: { onConflict?: string }) => {
        mode = "upsert"; payload = val; onConflict = uOpts?.onConflict ?? ""; return builder;
      },
      update: (val: unknown) => { mode = "update"; payload = val; return builder; },
      delete: () => { mode = "delete"; return builder; },
      eq: (col: string, val: unknown) => push({ kind: "eq", col, val }),
      neq: (col: string, val: unknown) => push({ kind: "neq", col, val }),
      in: (col: string, val: unknown[]) => push({ kind: "in", col, val }),
      is: (col: string, val: unknown) => push({ kind: "is", col, val }),
      not: (col: string, op: string, val: unknown) => push({ kind: "not", col, op, val }),
      ilike: (col: string, val: unknown) => push({ kind: "ilike", col, val }),
      gte: (col: string, val: unknown) => push({ kind: "gte", col, val }),
      lte: (col: string, val: unknown) => push({ kind: "lte", col, val }),
      lt: (col: string, val: unknown) => push({ kind: "lt", col, val }),
      gt: (col: string, val: unknown) => push({ kind: "gt", col, val }),
      or: (expr: string) => push({ kind: "or", expr }),
      order: (col: string, oOpts?: { ascending?: boolean }) => {
        orders.push({ col, asc: oOpts?.ascending !== false }); return builder;
      },
      limit: (n: number) => { limitN = n; return builder; },
      range: (from: number, to: number) => { rangeBounds = [from, to]; return builder; },
      maybeSingle: () => execute("maybe"),
      single: () => execute("single"),
      then: (ok: (v: DbResult) => unknown, err?: (e: unknown) => unknown) => execute("many").then(ok, err),
    };
    return builder;
  }

  /** The recipe `create` of the database's apply_sync_op: rows, nutrition and change log together, or nothing. */
  async function createRecipeOp(role: DbRole, userId: string, op: Row): Promise<DbResult> {
    const answer = (status: string): DbResult => ({ data: { op_id: op.op_id, status }, error: null });
    if (op.entity !== "recipes" || op.kind !== "create") return answer("unsupported");
    if (tables["public.recipes"].some((r) => r.id === op.entity_id)) return answer("conflict");
    const payload = op.payload as Row & { items: Row[] };
    const touched = ["public.recipes", "public.recipe_revisions", "public.recipe_items", "public.change_log"];
    const before = touched.map((k) => [...tables[k]]);
    const total: Record<string, number> = { protein: 0, carbohydrate: 0, fat_total: 0, energy_kcal: 0 };
    for (const item of payload.items) {
      const per = opts.per100g?.(String(item.food_ref_id));
      if (!per) continue;
      const share = Number(item.grams) / 100 / Number(payload.servings);
      total.protein += per.protein * share;
      total.carbohydrate += per.carbs * share;
      total.fat_total += per.fat * share;
      total.energy_kcal += (per.protein * 4 + per.carbs * 4 + per.fat * 9) * share;
    }
    const nutrients = Object.fromEntries(Object.entries(total).map(([code, v]) => [code, Math.round(v * 10_000) / 10_000]));
    const revisionId = crypto.randomUUID();
    const writes: Array<[string, unknown]> = [
      ["recipes", {
        id: op.entity_id, user_id: userId, name: payload.name, servings: payload.servings, yield_grams: payload.yield_grams,
        rev: 1, deleted_at: null,
      }],
      ["recipe_revisions", { id: revisionId, recipe_id: op.entity_id, rev: 1, nutrients_per_serving: nutrients }],
      ["recipe_items", payload.items.map((item) => ({ ...item, recipe_revision_id: revisionId }))],
      ["change_log", { user_id: userId, entity: "recipes", entity_key: op.entity_id, rev: 1, op: "create", op_id: op.op_id }],
    ];
    for (const [table, rows] of writes) {
      const target = makeBuilder("public", table, role) as { insert: (v: unknown) => PromiseLike<DbResult> };
      const { error } = await target.insert(rows);
      if (error) {
        touched.forEach((k, i) => { tables[k] = before[i]; });
        return { data: null, error };
      }
    }
    opts.onRecipeSaved?.();
    return answer("applied");
  }

  function makeClient(role: DbRole) {
    return {
      schema: (s: string) => ({ from: (t: string) => makeBuilder(s, t, role) }),
      from: (t: string) => makeBuilder("public", t, role),
      rpc: async (fn: string, args?: Row): Promise<DbResult> => {
        rpcCalls.push(fn);
        if (fn === "apply_sync_op") return createRecipeOp(role, String(args?.p_user_id), args?.p_op as Row);
        if (fn === "care_accolades_sync") return { data: { granted: [] }, error: null };
        if (fn === "care_accolades_seen") return { data: 1, error: null };
        if (fn === "delete_account") return { data: { status: "deleted" }, error: null };
        return { data: null, error: null };
      },
      auth: {
        getClaims: async () => ({
          data: { claims: { amr: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }] } },
          error: null,
        }),
        admin: { deleteUser: async () => ({ data: {}, error: null }) },
      },
      storage: {
        from: (bucketName: string) => {
          const set = buckets[bucketName] ?? (buckets[bucketName] = new Set());
          return {
            createSignedUploadUrl: async (path: string) => ({
              data: { signedUrl: `https://signed.local/upload/${path}`, token: "tok" }, error: null,
            }),
            createSignedUrl: async (path: string, ttl: number) => {
              signedMediaPaths.push(path);
              return { data: { signedUrl: `https://signed.local/read/${path}?ttl=${ttl}` }, error: null };
            },
            list: async (prefix: string, lOpts?: { limit?: number; offset?: number; search?: string }) => {
              if (missingBuckets.has(bucketName)) return { data: null, error: { message: "Bucket not found" } };
              if (failListPrefixes.has(prefix)) return { data: null, error: { message: "list failed" } };
              if (storageFiles.size > 0 && set.size === 0) {
                const out: Array<{ name: string }> = [];
                for (const full of storageFiles.keys()) {
                  const slash = full.lastIndexOf("/");
                  const dir = slash >= 0 ? full.slice(0, slash) : "";
                  const name = slash >= 0 ? full.slice(slash + 1) : full;
                  if (dir === prefix && (!lOpts?.search || name.includes(lOpts.search))) out.push({ name });
                }
                return { data: out, error: null };
              }
              const offset = lOpts?.offset ?? 0;
              const limit = lOpts?.limit ?? 1000;
              if (prefix === "") {
                const folders = [...new Set([...set].map((f) => f.split("/")[0]).filter(Boolean))];
                return { data: folders.slice(offset, offset + limit).map((name) => ({ id: null, name })), error: null };
              }
              const out: Array<{ id: string; name: string; created_at: string }> = [];
              for (const full of set) {
                if (full.startsWith(`${prefix}/`)) {
                  out.push({
                    id: full, name: full.slice(prefix.length + 1),
                    created_at: bucketCreatedAt.get(`${bucketName}:${full}`) ?? "2026-12-10T00:00:00Z",
                  });
                }
              }
              return { data: out.slice(offset, offset + limit), error: null };
            },
            download: async (path: string) => {
              if (failStorage.delete("download")) throw new TypeError("terminated");
              const content = storageFiles.get(path);
              return content
                ? { data: new Blob([Buffer.from(content, "base64")]), error: null }
                : { data: null, error: { message: "Not found" } };
            },
            move: async (from: string, to: string) => {
              if (failStorage.delete("move")) return { data: null, error: { message: "move failed" } };
              const content = storageFiles.get(from);
              if (content === undefined || storageFiles.has(to)) return { data: null, error: { message: "Object not found" } };
              storageFiles.delete(from); storageFiles.set(to, content);
              return { data: { message: "Successfully moved" }, error: null };
            },
            upload: async (path: string, body: Uint8Array, uOpts?: { contentType?: string; upsert?: boolean }) => {
              if (failStorage.delete("upload")) return { data: null, error: { message: "upload failed" } };
              if (storageFiles.has(path) && !uOpts?.upsert) return { data: null, error: { message: "The resource already exists" } };
              storageFiles.set(path, Buffer.from(body).toString("base64")); uploads.push({ path, contentType: uOpts?.contentType });
              return { data: { path }, error: null };
            },
            remove: async (paths: string[]) => {
              if (failStorage.delete("remove")) return { data: null, error: { message: "remove failed" } };
              if (failRemoveBuckets.has(bucketName)) {
                return { data: null, error: { message: `${bucketName} remove failed` } };
              }
              for (const p of paths) {
                removedPaths.push(p);
                set.delete(p);
                storageFiles.delete(p);
              }
              return { data: [], error: null };
            },
          };
        },
      },
    };
  }

  const userClient = makeClient("user");
  const adminClient = makeClient("admin");
  return {
    tables, buckets, bucketCreatedAt, storageFiles, failOps, failRemoveBuckets, failStorage,
    failListPrefixes, missingBuckets, signedMediaPaths, removedPaths, uploads, rpcCalls, updateCalls,
    get adminSocialAccountsReads() { return adminSocialAccountsReads; },
    get totalQueries() { return totalQueries; },
    setOnQuery(fn: typeof onQuery) { onQuery = fn; },
    resetCounters() { signedMediaPaths.length = 0; adminSocialAccountsReads = 0; totalQueries = 0; },
    client: userClient,
    userClient,
    adminClient,
  };
}

export type MockDb = ReturnType<typeof createMockDb>;

export function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

export const idParam = (id: string) => ({ params: Promise.resolve({ id }) });
export const handleParam = (handle: string) => ({ params: Promise.resolve({ handle }) });
export const modOk = (spectrumScore = 80, reasonCodes = ["supportive"]) => ({
  passed: true, spectrumScore, domainOk: true, visualOk: true, reasonCodes,
});

export type SeedAccountOpts = {
  userId: string;
  profileId?: string | null;
  handle?: string;
  displayName?: string;
  bio?: string;
  avatarPath?: string | null;
  tribe?: string;
  city?: string | null;
  timeZone?: string;
  birthYear?: number | null;
  birthDate?: string | null;
  adultVerified?: boolean;
  adultVerifiedAt?: string | null;
  socialOptedIn?: boolean;
  isAdult?: boolean;
  isActive?: boolean;
  skipAccount?: boolean;
  skipProfile?: boolean;
  settingsExtra?: Row;
};

export function seedAccount(db: MockDb, opts: SeedAccountOpts) {
  const birthDate = opts.birthDate === undefined ? "1992-04-10" : opts.birthDate;
  const birthYear = opts.birthYear === undefined ? (birthDate ? Number(birthDate.slice(0, 4)) : null) : opts.birthYear;
  const tribe = opts.tribe ?? "sweet";
  const settings: Row = { user_id: opts.userId, time_zone: opts.timeZone ?? "UTC", ...opts.settingsExtra };
  if (birthYear !== null) settings.birth_year = birthYear;
  db.tables["public.user_settings"].push(settings);

  const profileId = opts.profileId ?? null;
  if (!opts.skipAccount && profileId) {
    db.tables["public.social_accounts"].push({
      user_id: opts.userId, public_profile_id: profileId,
      adult_verified: opts.adultVerified ?? true, adult_birth_date: birthDate,
      adult_verified_at: opts.adultVerifiedAt === undefined ? "2026-12-01T00:00:00Z" : opts.adultVerifiedAt,
      tribe, social_opted_in: opts.socialOptedIn ?? true, updated_at: "2026-12-01T00:00:00Z",
    });
  }
  if (!opts.skipProfile && profileId) {
    const handle = opts.handle ?? `h_${opts.userId.slice(-4)}`;
    db.tables["social.profiles"].push({
      public_profile_id: profileId, user_id: opts.userId, handle,
      display_name: opts.displayName ?? handle, bio: opts.bio ?? "Meal prep",
      avatar_path: opts.avatarPath ?? null, tribe,
      city: opts.city === undefined ? "Austin" : opts.city,
      is_adult: opts.isAdult ?? true, is_active: opts.isActive ?? true,
    });
  }
}

export function seedPost(db: MockDb, overrides: Row) {
  const row: Row = {
    kind: "tip", caption: "Synthetic peer post", media_path: null, poster_path: null,
    mime_type: null, duration_sec: null, tribe: "salty", city: "Austin", tags: ["prep"],
    recipe_payload: null, meal_cost_cents: 650, status: "published", spectrum_score: 85,
    created_at: "2026-12-12T10:00:00.000Z", ...overrides,
  };
  db.tables["social.posts"].push(row);
  return row;
}

export function seedDmPrefs(db: MockDb, profileId: string, overrides: Row = {}) {
  db.tables["social.dm_preferences"].push({
    profile_id: profileId, allow_dms_from: "members", daily_cap: 20,
    cooldown_seconds: 30, updated_at: "2026-12-12T00:00:00Z", ...overrides,
  });
}

type PlainHandler = (request: NextRequest) => Promise<Response>;
type ParamHandler<P> = (request: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;
type PlainRoute = { GET?: PlainHandler; POST?: PlainHandler };
type IdRoute = { GET?: ParamHandler<{ id: string }>; POST?: ParamHandler<{ id: string }> };
type HandleRoute = { GET?: ParamHandler<{ handle: string }> };

export function protectedRouteCalls(
  r: {
    feed: PlainRoute; posts: PlainRoute; upload: PlainRoute; interact: IdRoute;
    comments: IdRoute; messages: PlainRoute; circles: PlainRoute; handle: HandleRoute;
  },
  peerPost: string,
  peerProf: string,
  peerHandle = "peer_adult",
  circleJoin = true,
): Array<{ name: string; run: () => Promise<Response> }> {
  const base = "http://localhost/api/social";
  const postUrl = `${base}/posts/${peerPost}`;
  return [
    { name: "GET /feed", run: () => r.feed.GET!(req(`${base}/feed`)) },
    { name: "GET /posts", run: () => r.posts.GET!(req(`${base}/posts`)) },
    { name: "POST /posts", run: () => r.posts.POST!(req(`${base}/posts`, "POST", { kind: "tip", caption: "Protein oats", tribe: "sweet" })) },
    { name: "POST /upload", run: () => r.upload.POST!(req(`${base}/media/upload-url`, "POST", { mimeType: "image/jpeg", byteLength: 2048 })) },
    { name: "POST /interact", run: () => r.interact.POST!(req(`${postUrl}/interact`, "POST", { action: "like" }), idParam(peerPost) as never) },
    { name: "GET /comments", run: () => r.comments.GET!(req(`${postUrl}/comments`), idParam(peerPost) as never) },
    { name: "POST /comments", run: () => r.comments.POST!(req(`${postUrl}/comments`, "POST", { body: "Nice bowl!" }), idParam(peerPost) as never) },
    { name: "GET /messages", run: () => r.messages.GET!(req(`${base}/messages`)) },
    { name: "POST /messages", run: () => r.messages.POST!(req(`${base}/messages`, "POST", { recipientProfileId: peerProf, body: "Hey!" })) },
    { name: "GET /circles", run: () => r.circles.GET!(req(`${base}/circles`)) },
    { name: "POST /circles", run: () => r.circles.POST!(req(`${base}/circles`, "POST", { circleId: "sugar", join: circleJoin })) },
    { name: "GET /profiles/[handle]", run: () => r.handle.GET!(req(`${base}/profiles/${peerHandle}`), handleParam(peerHandle) as never) },
  ];
}

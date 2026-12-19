/** Shared local-Supabase helpers for tests/tenancy/admin-*.test.ts canary suites. */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookieJar, createRequestClient } from "@/lib/supabase/server";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { adminClient as testAdmin } from "@/tests/helpers/supabase";

const URL = process.env.SUPABASE_TEST_URL ?? "";
const ANON = process.env.SUPABASE_TEST_ANON_KEY ?? "";
const SERVICE = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? "";
export const LOCAL_READY = URL.startsWith("http://127.0.0.1") && Boolean(ANON && SERVICE);

export type LocalAccount = { id: string; client: SupabaseClient; cookie: string };

export function setLocalPublicEnv(): void {
  process.env.NEXT_PUBLIC_SUPABASE_URL = URL;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = ANON;
}

export async function cookieFor(client: SupabaseClient): Promise<string> {
  const session = (await client.auth.getSession()).data.session!;
  const seed = new Request("https://app.test/seed");
  await createRequestClient(seed).auth.setSession({
    access_token: session.access_token, refresh_token: session.refresh_token,
  });
  return cookieJar(seed).map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
}

export function createAccountPool(prefix: string, getAdmin: () => SupabaseClient = testAdmin) {
  const ids: string[] = [];
  return {
    ids,
    async create(label: string): Promise<LocalAccount> {
      const email = `${prefix}-${label}-${crypto.randomUUID()}@example.test`;
      const password = `local-${crypto.randomUUID()}-A1!`;
      const made = await getAdmin().auth.admin.createUser({ email, password, email_confirm: true });
      if (made.error || !made.data.user) throw made.error ?? new Error("user create failed");
      ids.push(made.data.user.id);
      const client = createClient(URL, ANON, { auth: { persistSession: false } });
      const signed = await client.auth.signInWithPassword({ email, password });
      if (signed.error) throw signed.error;
      return { id: made.data.user.id, client, cookie: await cookieFor(client) };
    },
    async cleanup(): Promise<void> {
      for (const id of ids) await getAdmin().auth.admin.deleteUser(id);
    },
  };
}

export function authReq(
  account: Pick<LocalAccount, "cookie">,
  path: string,
  opts: { method?: string; body?: unknown; claimedId?: string; headers?: Record<string, string> } = {},
): Request {
  const hasBody = opts.body !== undefined;
  return new Request(`https://app.test${path}`, {
    method: opts.method ?? (hasBody ? "POST" : "GET"),
    headers: {
      cookie: account.cookie,
      ...accountHeaderFromCookie(account.cookie),
      ...(opts.claimedId ? { "x-smc-account": opts.claimedId } : {}),
      ...(hasBody ? { "content-type": "application/json" } : {}),
      ...(opts.headers ?? {}),
    },
    ...(hasBody ? { body: JSON.stringify(opts.body) } : {}),
  });
}

export async function mustInsert<T = Record<string, unknown>>(
  table: string,
  row: Record<string, unknown>,
  admin: SupabaseClient = testAdmin(),
): Promise<T> {
  const { data, error } = await admin.from(table).insert(row).select("*").single();
  if (error) throw new Error(`seed ${table}: ${error.message}`);
  return data as T;
}

export async function rowsOf(
  table: string,
  userId: string,
  columns = "*",
  admin: SupabaseClient = testAdmin(),
): Promise<Record<string, unknown>[]> {
  const { data, error } = await admin.from(table).select(columns).eq("user_id", userId);
  if (error) throw new Error(`read ${table}: ${error.message}`);
  return (data ?? []) as unknown as Record<string, unknown>[];
}

/** The browser build swaps three parts of supabase-js and two of auth-js for a stand-in: the client must work with it, and no browser code may need them. */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type * as SupabaseJs from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";
import * as standIn from "./not-in-browser";

const PARTS = ["@supabase/functions-js", "@supabase/realtime-js", "@supabase/storage-js"], AUTH_PARTS = ["./lib/webauthn", "./lib/web3/ethereum"];
const ROOT = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(file, "utf8");
const dist = path.dirname(createRequire(__filename).resolve("@supabase/supabase-js"));
const auth = createRequire(path.join(dist, "index.cjs")).resolve("@supabase/auth-js");

/** The installed supabase-js and auth-js, with the stand-in where the browser build puts it. */
function browserBuild(): typeof SupabaseJs {
  const loaded = new Map<string, { exports: unknown }>();
  const load = (file: string): unknown => {
    const known = loaded.get(file), real = createRequire(file), mod = { exports: {} };
    if (known) return known.exports;
    loaded.set(file, mod);
    new Function("require", "module", "exports", read(file))((id: string) => ([...PARTS, ...AUTH_PARTS].includes(id) ? standIn
      : id === "@supabase/auth-js" || id.startsWith(".") ? load(real.resolve(id)) : real(id)), mod, mod.exports);
    return mod.exports;
  };
  return load(path.join(dist, "index.cjs")) as typeof SupabaseJs;
}
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const USER = { id: "11111111-2222-4333-8444-555555555555", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "" };
const session = (name: string, expiresIn: number) => {
  const exp = Math.floor(Date.now() / 1000) + expiresIn;
  return { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: USER.id, exp, name })}.c2ln`, refresh_token: `refresh-${name}`,
    token_type: "bearer", expires_in: 3600, expires_at: exp, user: USER };
};

describe("supabase-js without realtime, storage, functions, passkeys and wallets", () => {
  it("only the browser build gets the stand-in, and it has every name supabase-js and auth-js ask for", () => {
    for (const part of [...PARTS, ...AUTH_PARTS]) expect(nextConfig.turbopack?.resolveAlias?.[part]).toEqual({ browser: "./lib/supabase/not-in-browser.ts" });
    const asked = [path.join(dist, "index.mjs"), path.join(path.dirname(auth), "../module/GoTrueClient.js")]
      .flatMap((file) => [...read(file).matchAll(/^import \{([^}]+)\} from ["']([^"']+)["']/gm)]).filter(([, , from]) => [...PARTS, ...AUTH_PARTS].includes(from!))
      .flatMap(([, names]) => names!.split(",").map((n) => n.trim().split(" as ")[0]!)).filter(Boolean);
    expect(asked).toEqual(expect.arrayContaining(["RealtimeClient", "StorageClient", "FunctionsClient", "WebAuthnApi", "createSiweMessage"]));
    expect(asked.filter((name) => !(name in standIn))).toEqual([]);
  });

  it("refreshes a stored session, reads a table with it, and signs out", async () => {
    const kept = new Map([["key", JSON.stringify(session("old", -60))]]), fresh = session("new", 3600);
    let calls: string[] = [], events: string[] = [];
    const db = browserBuild().createClient("https://example.supabase.co", "sb_publishable_test", {
      auth: { storageKey: "key", autoRefreshToken: false, detectSessionInUrl: false,
        storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); }, removeItem: (k) => { kept.delete(k); } } },
      global: { fetch: async (url, init) => {
        const at = new URL(String(url)).pathname; calls = [...calls, `${at} ${new Headers(init?.headers).get("authorization")}`];
        return at.endsWith("/token") ? Response.json(fresh) : at.endsWith("/logout") ? new Response(null, { status: 204 }) : Response.json([{ id: 1 }]);
      } },
    });
    db.auth.onAuthStateChange((event) => { events = [...events, event]; });
    expect((await db.from("foods").select("id")).data).toEqual([{ id: 1 }]);
    expect(calls.at(-1)).toBe(`/rest/v1/foods Bearer ${fresh.access_token}`);
    expect((await db.auth.signOut()).error).toBeNull();
    expect([kept.has("key"), events]).toEqual([false, expect.arrayContaining(["TOKEN_REFRESHED", "SIGNED_OUT"])]);
    expect(() => db.storage.from("media")).toThrow("Supabase storage is not in the browser build");
    expect(() => db.channel("room")).toThrow("Supabase realtime is not in the browser build");
    expect(() => db.functions.invoke("job")).toThrow("Supabase functions is not in the browser build");
  });

  it("no code outside the server folders uses them", () => {
    const server = /^(app\/api\/|lib\/server\/)|(^|\/)route\.ts$|\.test\.tsx?$/;
    const uses = new RegExp([
      String.raw`["']@supabase/(functions|realtime|storage)-js["']`,
      String.raw`\.storage\s*[?!]?\.\s*(from|listBuckets|getBucket|createBucket)\b`,
      String.raw`\.functions\s*[?!]?\.\s*invoke\b`,
      String.raw`\.realtime\b`,
      String.raw`\b(signInWithPasskey|registerPasskey|signInWithWeb3)\b|\.passkey\b|\.mfa\s*[?!]?\.\s*webauthn\b`,
      String.raw`\.(channel|getChannels|removeChannel|removeAllChannels)\s*\(`,
    ].join("|"));
    const files = ["app", "components", "lib"]
      .flatMap((dir) => readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f.split(path.sep).join("/")}`))
      .filter((f) => /\.tsx?$/.test(f) && !server.test(f) && f !== "lib/supabase/not-in-browser.ts");
    expect(files.length).toBeGreaterThan(500);
    expect(files.filter((f) => uses.test(read(path.join(ROOT, f))))).toEqual([]);
    expect(uses.test('const up = await client.storage\n    .from("media")')).toBe(true);
  });
});

/** The browser build swaps three parts of supabase-js for a stand-in: the client must work with it, and no browser code may need them. */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type * as SupabaseJs from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";
import * as standIn from "./not-in-browser";

const PARTS = ["@supabase/functions-js", "@supabase/realtime-js", "@supabase/storage-js"];
const ROOT = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(file, "utf8");
const dist = path.dirname(createRequire(__filename).resolve("@supabase/supabase-js"));

/** The installed supabase-js, with the stand-in where the browser build puts it. */
function browserBuild(): typeof SupabaseJs {
  const file = path.join(dist, "index.cjs"), real = createRequire(file), mod = { exports: {} };
  new Function("require", "module", "exports", read(file))((id: string) => (PARTS.includes(id) ? standIn : real(id)), mod, mod.exports);
  return mod.exports as typeof SupabaseJs;
}
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const USER = { id: "11111111-2222-4333-8444-555555555555", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "" };
const session = (name: string, expiresIn: number) => {
  const exp = Math.floor(Date.now() / 1000) + expiresIn;
  return { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: USER.id, exp, name })}.c2ln`, refresh_token: `refresh-${name}`,
    token_type: "bearer", expires_in: 3600, expires_at: exp, user: USER };
};

describe("supabase-js without realtime, storage and functions", () => {
  it("only the browser build gets the stand-in, and it has every name supabase-js asks for", () => {
    for (const part of PARTS) expect(nextConfig.turbopack?.resolveAlias?.[part]).toEqual({ browser: "./lib/supabase/not-in-browser.ts" });
    const asked = [...read(path.join(dist, "index.mjs")).matchAll(/^import \{([^}]+)\} from "([^"]+)"/gm)]
      .filter(([, , from]) => PARTS.includes(from!)).flatMap(([, names]) => names!.split(",").map((n) => n.trim().split(" as ")[0]!));
    expect(asked).toEqual(expect.arrayContaining(["RealtimeClient", "StorageClient", "FunctionsClient"]));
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

/** Fast logging (2026-11-21): `/log` redirects, intent parsing/fallback, route guard, and manifest shortcuts. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { logRedirectPath, parseLogIntent, resolveLogIntent, slotOnDay, withoutLogIntent } from "@/lib/log/log-intent";

const redirect = vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); });
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));

describe("log-intent, /log route & manifest", () => {
  it("redirects, parses, strips parameters, checks slots, and resolves fallbacks", () => {
    const day = [{ slot: "meal-1" as const }, { slot: "meal-2" as const }];
    const all = { methods: ["text", "voice", "label", "photo"] as const, scan: true };
    expect([
      logRedirectPath({ mode: "voice", slot: "meal-2" }), logRedirectPath({ mode: "fax", slot: "lunch" }),
      logRedirectPath({ mode: "photo", slot: "<script>" }), logRedirectPath({ mode: "photo", shared: "1" }),
      logRedirectPath({ mode: ["barcode", "text"] }),
      parseLogIntent("?log=photo&slot=meal-3"), parseLogIntent("?d=2026-11-21"), parseLogIntent(""),
      parseLogIntent("?log=open"), parseLogIntent("?log=nonsense&slot=nope"),
      parseLogIntent("?mode=voice&slot=meal-2", "/log"), parseLogIntent("", "/log"),
      withoutLogIntent("?d=2026-11-21&log=voice&slot=meal-1"), withoutLogIntent("?log=voice"),
      withoutLogIntent("?mode=voice&slot=meal-1&d=2026-11-21", "/log"),
      slotOnDay("meal-2", day), slotOnDay("meal-6", day), slotOnDay(null, day),
    ]).toEqual([
      "/?log=voice&slot=meal-2", "/?log=open", "/?log=photo", "/?log=photo", "/?log=barcode",
      { mode: "photo", slot: "meal-3" }, null, null, { mode: null, slot: null }, { mode: null, slot: null },
      { mode: "voice", slot: "meal-2" }, { mode: null, slot: null },
      { pathname: "/", search: "?d=2026-11-21" }, { pathname: "/", search: "" }, { pathname: "/", search: "?d=2026-11-21" },
      "meal-2", null, null,
    ]);
    for (const m of all.methods) expect(resolveLogIntent(m, all)).toEqual({ kind: "capture", method: m });
    expect([
      resolveLogIntent("barcode", all), resolveLogIntent("voice", { methods: ["text"], scan: false }),
      resolveLogIntent("voice", { methods: [], scan: false }), resolveLogIntent("photo", { methods: ["text"], scan: true }),
      resolveLogIntent("barcode", { methods: ["text"], scan: false }), resolveLogIntent(null, all),
    ]).toEqual([{ kind: "scan" }, { kind: "capture", method: "text" },
      { kind: "sheet" }, { kind: "sheet" }, { kind: "sheet" }, { kind: "sheet" }]);
  });

  it("guards /log with middleware, has no share route, and declares manifest shortcuts", async () => {
    const { default: LogPage } = await import("@/app/log/page");
    await expect(LogPage({ searchParams: Promise.resolve({ mode: "barcode", slot: "meal-4" }) }))
      .rejects.toThrow("REDIRECT /?log=barcode&slot=meal-4");
    expect(fs.existsSync(path.resolve(__dirname, "../../../app/log/share"))).toBe(false);
    const mw = fs.readFileSync(path.resolve(__dirname, "../../../middleware.ts"), "utf8");
    const matcher = /matcher: \["([^"]+)"\]/.exec(mw)?.[1]?.replace(/\\\\/g, "\\");
    expect(new RegExp(`^${matcher}$`).test("/log")).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../public/manifest.webmanifest"), "utf8"));
    expect(Object.fromEntries(manifest.shortcuts.map((s: { url: string; name: string }) => [s.url, s.name]))).toEqual({
      "/log?mode=voice": "Log by voice", "/log?mode=photo": "Photo of a meal", "/log?mode=barcode": "Scan a barcode",
    });
    for (const s of manifest.shortcuts) expect(s.icons?.[0]?.src).toMatch(/^\/icon-/);
    expect(manifest.share_target).toBeUndefined();
  });
});

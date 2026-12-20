/** Phase 19 guards: closed-by-default rebalance access gate and removal of SlotCard's unused isMissed prop. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { rebalanceAccessEnabled } from "@/lib/server/rebalance-access";

const USER = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
const readStripped = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");

describe("rebalanceAccessEnabled and isMissed hand-off", () => {
  it.each([
    [{}, false], [{ REBALANCE_PANEL_USER_IDS: "" }, false], [{ REBALANCE_PANEL_USER_IDS: " , " }, false],
    [{ REBALANCE_PANEL_USER_IDS: "", NODE_ENV: "development", SUPABASE_URL: "http://127.0.0.1:54321" }, false],
    [{ REBALANCE_PANEL_USER_IDS: `${OTHER}, ${USER}` }, true], [{ REBALANCE_PANEL_USER_IDS: OTHER }, false],
    [{ REBALANCE_PANEL_USER_IDS: "*" }, true],
  ])("access env %j -> %s", (env, expected) => expect(rebalanceAccessEnabled(USER, env)).toBe(expected));

  it("serves GET /api/rebalance/access privately and uncached for the session user", async () => {
    vi.resetModules();
    vi.doMock("@/lib/server/auth", async (orig) => ({
      ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn(async () => ({ client: {}, userId: USER })),
    }));
    const prior = process.env.REBALANCE_PANEL_USER_IDS;
    try {
      process.env.REBALANCE_PANEL_USER_IDS = USER;
      const { GET } = await import("@/app/api/rebalance/access/route");
      const res = await GET(new Request("http://test/api/rebalance/access"));
      expect([res.status, res.headers.get("Cache-Control"), await res.json()]).toEqual([200, "private, no-store", { enabled: true }]);
      delete process.env.REBALANCE_PANEL_USER_IDS;
      expect(await (await GET(new Request("http://test/api/rebalance/access"))).json()).toEqual({ enabled: false });
    } finally {
      if (prior === undefined) delete process.env.REBALANCE_PANEL_USER_IDS; else process.env.REBALANCE_PANEL_USER_IDS = prior;
      vi.doUnmock("@/lib/server/auth");
    }
  });

  it("removes isMissed from SlotCard, app/page.tsx, and SlotCard test callers", () => {
    expect(readStripped("components/SlotCard.tsx")).not.toMatch(/\bisMissed\b/);
    for (const sym of [/\bisMissed\b/, /\bisPastDay\b/, /\bdayHasActivity\b/]) expect(readStripped("app/page.tsx")).not.toMatch(sym);
    const callers = ["components/SlotCard.test.tsx", "components/SlotCard.actions.test.tsx",
      "components/SlotCard.rule-marks.test.tsx", "components/SlotCard.empty-focus.test.tsx",
      "components/SlotCard.notes.test.tsx", "tests/cards/today.test.tsx", "tests/design/overflow.test.tsx"]
      .filter((f) => existsSync(path.join(process.cwd(), f)));
    expect(callers).toContain("components/SlotCard.test.tsx");
    for (const file of callers) {
      expect({ file, found: /\bisMissed\b/.test(readStripped(file)) }).toEqual({ file, found: false });
    }
  });
});

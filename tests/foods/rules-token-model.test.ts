// @vitest-environment jsdom
/** JA-014 & W014 (A031): newest rules-token model (300 seeded runs) and Avoid/Eats membership watermark. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import * as rules from "@/lib/foods/rules-epoch";
import { loadStore, saveStore } from "@/lib/store";
import { F } from "@/tests/helpers/meal-foods";

type Token = { rulesVersion: number; evidenceVersion: number };
const tok = (rulesVersion: number, evidenceVersion: number): Token => ({ rulesVersion, evidenceVersion });
const mulberry32 = (seed: number) => {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const signals = (run: () => void) => {
  const count = { selections: 0, synced: 0 };
  const onSel = () => { count.selections += 1; }; const onSync = () => { count.synced += 1; };
  window.addEventListener(rules.RECIPE_SELECTIONS_EVENT, onSel); window.addEventListener(rules.SYNCED_EVENT, onSync);
  run();
  window.removeEventListener(rules.RECIPE_SELECTIONS_EVENT, onSel); window.removeEventListener(rules.SYNCED_EVENT, onSync);
  return count;
};

beforeEach(() => { rules.resetFoodRulesMemoryForTests(); });
afterEach(() => { unbindAccount(); localStorage.clear(); });

describe("rules token and membership watermark", () => {
  it("holds newest rules token across 300 seeded two-account sequences", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      rules.resetFoodRulesMemoryForTests();
      const next = mulberry32(seed); const pick = (n: number) => Math.floor(next() * n);
      const newest = new Map<string, Token>();
      const verdicts: { account: string; token: Token; stamp: number; newsSince: boolean }[] = [];
      let expected = 0; const stored = rules.foodRulesEpoch();
      const seen = signals(() => {
        for (let step = 0; step < 40; step += 1) {
          const account = pick(4) === 0 ? "b" : "a"; const known = newest.get(account); const b = known ?? tok(5, 5);
          const now = [tok(b.rulesVersion + 1 + pick(3), b.evidenceVersion), tok(b.rulesVersion, b.evidenceVersion + 1), b,
            tok(Math.max(0, b.rulesVersion - 1 - pick(3)), b.evidenceVersion),
            tok(b.rulesVersion + 1, Math.max(0, b.evidenceVersion - 1))][pick(5)];
          const news = !known || now.rulesVersion > known.rulesVersion || now.evidenceVersion > known.evidenceVersion;
          rules.noteRulesToken(now, account);
          if (news) {
            expected += 1;
            newest.set(account, known ? tok(Math.max(now.rulesVersion, known.rulesVersion),
              Math.max(now.evidenceVersion, known.evidenceVersion)) : now);
            for (const v of verdicts) v.newsSince = true;
          }
          verdicts.push({ account, token: now, stamp: rules.recipeVerdictEpoch(), newsSince: false });
          for (const v of verdicts) {
            const top = newest.get(v.account)!;
            const isNewest = v.token.rulesVersion === top.rulesVersion && v.token.evidenceVersion === top.evidenceVersion;
            expect([seed, step, rules.isNewestRulesToken(v.token, v.account)]).toEqual([seed, step, isNewest]);
            expect([seed, step, v.stamp === rules.recipeVerdictEpoch()]).toEqual([seed, step, !v.newsSince]);
          }
        }
      });
      expect([seed, seen.selections]).toEqual([seed, expected]);
      expect(seen.synced).toBe(0); expect(rules.foodRulesEpoch()).toBe(stored);
    }
  });

  it("handles mixed rise/fall, unseen accounts, and Avoid/Eats store watermark including silent pulls", () => {
    expect(rules.isNewestRulesToken(tok(7, 3), "a")).toBe(false);
    rules.noteRulesToken(tok(7, 3), "a");
    expect(signals(() => rules.noteRulesToken(tok(8, 2), "a")).selections).toBe(1);
    expect(rules.isNewestRulesToken(tok(8, 2), "a")).toBe(false);
    expect(rules.isNewestRulesToken(tok(8, 3), "a")).toBe(true);
    expect(signals(() => rules.noteRulesToken(tok(8, 3), "a")).selections).toBe(0);
    const start = rules.foodMembershipEpoch();
    rules.noteFoodStatuses({ a: { status: "eats" } }, { a: { status: "eats" }, b: undefined });
    expect(rules.foodMembershipEpoch()).toBe(start);
    rules.noteFoodStatuses({ a: { status: "eats" } }, { a: { status: "avoid" } });
    expect(rules.foodMembershipEpoch()).toBe(start + 1);
    rules.noteFoodStatuses({}, { b: { status: "avoid" } });
    expect(rules.foodMembershipEpoch()).toBe(start + 2);
    bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"); const base = loadStore();
    const eats = { ...base, foods: { ...base.foods, [F.oats.id]: { ...F.oats, status: "eats" as const } } };
    saveStore(eats); const before = rules.foodMembershipEpoch();
    saveStore({ ...eats, settings: { ...eats.settings, shiftMinutes: eats.settings.shiftMinutes + 5 } });
    expect(rules.foodMembershipEpoch()).toBe(before);
    saveStore({ ...eats, foods: { ...eats.foods, [F.oats.id]: { ...F.oats, status: "avoid" } } }, { silent: true });
    expect(rules.foodMembershipEpoch()).toBeGreaterThan(before);
  });
});

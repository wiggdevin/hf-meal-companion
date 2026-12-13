// @vitest-environment jsdom
/**
 * The one rule for the server's rules token (JA-014): the phone keeps, per account, the newest token
 * seen (the highest of each counter). Random sequences (rising, repeated, older, mixed, two accounts)
 * run against a plain reference: a verdict survives exactly while nothing newer was seen, and the
 * re-read signal fires once per real rise and once per first sighting, never otherwise.
 */
import { beforeEach, describe, expect, it } from "vitest";
import * as rules from "@/lib/foods/rules-epoch";

type Token = { rulesVersion: number; evidenceVersion: number };
const token = (rulesVersion: number, evidenceVersion: number): Token => ({ rulesVersion, evidenceVersion });

/** Seeded (mulberry32), so a failure names the sequence that made it. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function signals(run: () => void): { selections: number; synced: number } {
  const count = { selections: 0, synced: 0 };
  const onSelections = () => { count.selections += 1; };
  const onSynced = () => { count.synced += 1; };
  window.addEventListener(rules.RECIPE_SELECTIONS_EVENT, onSelections);
  window.addEventListener(rules.SYNCED_EVENT, onSynced);
  run();
  window.removeEventListener(rules.RECIPE_SELECTIONS_EVENT, onSelections);
  window.removeEventListener(rules.SYNCED_EVENT, onSynced);
  return count;
}

beforeEach(() => { rules.resetFoodRulesMemoryForTests(); });

describe("the newest rules token", () => {
  it("holds for 300 random sequences of two accounts", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      rules.resetFoodRulesMemoryForTests();
      const next = random(seed);
      const pick = (n: number) => Math.floor(next() * n);
      const newest = new Map<string, Token>();
      /** Every verdict "read" so far: its account, its token and the watermark it was stamped with. */
      const verdicts: { account: string; token: Token; stamp: number; newsSince: boolean }[] = [];
      let expected = 0;
      const stored = rules.foodRulesEpoch();
      const seen = signals(() => {
        for (let step = 0; step < 40; step += 1) {
          const account = pick(4) === 0 ? "b" : "a";
          const known = newest.get(account);
          const base = known ?? token(5, 5);
          const now = [token(base.rulesVersion + 1 + pick(3), base.evidenceVersion),
            token(base.rulesVersion, base.evidenceVersion + 1), base,
            token(Math.max(0, base.rulesVersion - 1 - pick(3)), base.evidenceVersion),
            token(base.rulesVersion + 1, Math.max(0, base.evidenceVersion - 1))][pick(5)];
          const news = !known || now.rulesVersion > known.rulesVersion || now.evidenceVersion > known.evidenceVersion;
          rules.noteRulesToken(now, account);
          if (news) {
            expected += 1;
            newest.set(account, known ? token(Math.max(now.rulesVersion, known.rulesVersion),
              Math.max(now.evidenceVersion, known.evidenceVersion)) : now);
            for (const verdict of verdicts) verdict.newsSince = true;
          }
          verdicts.push({ account, token: now, stamp: rules.recipeVerdictEpoch(), newsSince: false });
          for (const verdict of verdicts) {
            const top = newest.get(verdict.account)!;
            const isNewest = verdict.token.rulesVersion === top.rulesVersion
              && verdict.token.evidenceVersion === top.evidenceVersion;
            expect([seed, step, rules.isNewestRulesToken(verdict.token, verdict.account)]).toEqual([seed, step, isNewest]);
            expect([seed, step, verdict.stamp === rules.recipeVerdictEpoch()]).toEqual([seed, step, !verdict.newsSince]);
          }
        }
      });
      expect([seed, seen.selections]).toEqual([seed, expected]);
      // The stored offline answer hangs on this epoch: no token sighting may move it.
      expect(seen.synced).toBe(0);
      expect(rules.foodRulesEpoch()).toBe(stored);
    }
  });

  it("a token that raises one counter and lowers the other is news, and is not itself the newest", () => {
    rules.noteRulesToken(token(7, 3), "a");
    expect(signals(() => rules.noteRulesToken(token(8, 2), "a")).selections).toBe(1);
    expect(rules.isNewestRulesToken(token(8, 2), "a")).toBe(false);
    expect(rules.isNewestRulesToken(token(8, 3), "a")).toBe(true);
    expect(signals(() => rules.noteRulesToken(token(8, 3), "a")).selections).toBe(0);
  });

  it("an account whose token was never seen has no newest one to match", () => {
    expect(rules.isNewestRulesToken(token(7, 3), "a")).toBe(false);
  });
});

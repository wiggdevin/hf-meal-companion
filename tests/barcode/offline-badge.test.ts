/** What an offline scan says when its saved answer cannot be used as it is. */
import { beforeEach, expect, it } from "vitest";
import { badgeFor } from "@/components/coach/editors/BarcodeDraftEditor";
import { offlineMatch, toCachedRevision } from "@/lib/barcode/client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { noteFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { TEST_USER } from "@/tests/helpers/account";
import { BASE_MATCH, GTIN } from "./_helpers";

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });
const allowed = (ingredientsText: string | null = BASE_MATCH.ingredientsText) =>
  toCachedRevision({ ...BASE_MATCH, ingredientsText, policy: { verdict: "allowed" } }, GTIN);
const label = (row: ReturnType<typeof allowed>) => badgeFor(offlineMatch(row)!).label;

it("says the rules may have changed, not that there is no ingredient list", () => {
  const rows = [allowed(), allowed(null)];
  noteFoodRulesChanged();
  expect(rows.map(label)).toEqual(Array(2).fill("Not verified, your food rules may have changed — check the pack"));
});

it("keeps the ingredient list for an offline answer", () => {
  expect(offlineMatch(allowed())?.ingredientsText).toBe("Apple juice concentrate");
});

it("does not claim an older saved scan has no ingredient list", () => {
  const { ingredients_text: _t, ...older } = allowed();
  expect(label({ ...older, policy: { verdict: "unverified" } })).toBe("Not verified — check the pack");
});

it("still says when a product has no ingredient list", () => {
  expect(label({ ...allowed(null), policy: { verdict: "unverified" } })).toBe("No ingredient list — check the pack");
});

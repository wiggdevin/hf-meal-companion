import { beforeEach, describe, expect, it, vi } from "vitest";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { universeEntry } from "@/lib/foods/universe/manifest";
import { EVIDENCE_KEYS, evidenceFromInputs } from "@/lib/policy/allergens";
import type { EvidenceByFood } from "@/lib/server/allergen-evidence";
import type { Rec } from "./_priors_helpers";

const mocks = vi.hoisted(() => ({ adminClient: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => mocks.adminClient() }));
const { assertCommitTarget, main, planAnnotations } = await import("@/scripts/annotate-universe");
const PROD = "https://fivatgdpuenszxxnijpc.supabase.co", BRANCH = "https://abcdefghijklmnopqrst.supabase.co";
const item = (id: string) => deriveItem(universeEntry(id)!) as UniverseItem;
const rev = (it: UniverseItem, over: Rec = {}) => ({ id: 9000 + it.entry.fdcId % 1000, source_id: String(it.entry.fdcId),
  description: it.row.sr, category: it.row.srCategory ?? null, policy_categories: it.policyCategories, is_active: true, ...over });
const storedFor = (it: UniverseItem, id: number): EvidenceByFood =>
  new Map([[`catalog_revision:${id}`, evidenceFromInputs({ ingredientsText: null, labelComplete: false, foodName: it.row.sr })]]);
describe("annotate-universe write guard and planAnnotations", () => {
  beforeEach(() => mocks.adminClient.mockReset());
  it("guards targets, opens no client when refused/unknown, plans diffs once, and keeps Jev holds", async () => {
    for (const [args, url, err] of [[[], PROD, null], [["--commit"], BRANCH, null], [["--commit"], PROD, /--commit refuses production/],
      [["--commit", "--production"], PROD, null], [["--production"], PROD, /only applies together with --commit/],
      [["--commit", "--production"], BRANCH, /is not production/], [["--commit"], "not a url", /cannot identify/]] as const) {
      const fn = () => assertCommitTarget([...args], url);
      if (err) expect(fn).toThrow(err); else expect(fn).not.toThrow();
    }
    vi.stubEnv("SUPABASE_URL", PROD);
    await expect(main(["--commit"])).rejects.toThrow(/refuses production/);
    await expect(main(["--fix"])).rejects.toThrow(/unknown argument/);
    expect(mocks.adminClient).not.toHaveBeenCalled(); vi.unstubAllEnvs();
    const chicken = item("chicken-breast-roasted"), tofu = item("tofu-firm");
    const dup = planAnnotations([chicken, tofu], [rev(tofu), rev(tofu, { id: 2 })], new Map());
    expect([dup.problems.length, dup.evidenceFoods, dup.categoryWrites]).toEqual([2, [], []]);
    const drift = planAnnotations([chicken], [rev(chicken, { description: "Chicken, other" })], new Map());
    expect([drift.problems[0], drift.evidenceFoods]).toEqual([expect.stringMatching(/chicken-breast-roasted: revision/), []]);
    const row = rev(chicken, { policy_categories: null }), first = planAnnotations([chicken], [row], new Map());
    expect([first.categoryWrites, first.evidenceChanges.length])
      .toEqual([[{ revisionId: row.id, itemId: chicken.entry.id, keys: [] }], EVIDENCE_KEYS.length]);
    expect(first.evidenceFoods[0]).toMatchObject({ foodKey: `catalog_revision:${row.id}`, foodName: chicken.row.sr,
      ingredientsText: null, labelComplete: false, userId: null });
    const again = planAnnotations([chicken], [rev(chicken, { policy_categories: [] })], storedFor(chicken, row.id));
    expect([again.categoryWrites, again.evidenceChanges]).toEqual([[], []]);
    const tofuRow = rev(tofu), stored = storedFor(tofu, tofuRow.id);
    stored.get(`catalog_revision:${tofuRow.id}`)!.dairy = { level: "listed", labelComplete: false, held: true };
    expect(planAnnotations([tofu], [tofuRow], stored).evidenceChanges).toEqual([]);
  });
});

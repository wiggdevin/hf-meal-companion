import { expect, it } from "vitest";
import { readAllergenEvidence } from "@/lib/server/allergen-evidence";
import { rowsClient } from "./_ports_helpers";
const KEY = "catalog_revision:70";
it.each([
  ["raw listed after canonical no_evidence", "tree-nut",
    [{ allergen: "tree-nut", level: "no_evidence", label_complete: false },
      { allergen: "tree nut", level: "listed", label_complete: false }],
    { level: "listed", labelComplete: false }],
  ["raw listed before canonical no_evidence", "tree-nut",
    [{ allergen: "tree nut", level: "listed", label_complete: false },
      { allergen: "tree-nut", level: "no_evidence", label_complete: false }],
    { level: "listed", labelComplete: false }],
  ["not_listed over no_evidence duplicate", "crustacean",
    [{ allergen: "crustacean shellfish", level: "not_listed", label_complete: true },
      { allergen: "crustacean", level: "no_evidence", label_complete: false }],
    { level: "not_listed", labelComplete: true }],
])("merges duplicate rows monotonically: %s", async (_label, key, rows, expected) => {
  const client = rowsClient({ food_allergen_evidence: rows.map((r) => ({ food_key: KEY, ...r })) });
  expect((await readAllergenEvidence(client, [KEY])).get(KEY)?.[key]).toEqual(expected);
});

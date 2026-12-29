/** Taste counts no food that the account avoids by name only. */
import { expect, it, vi } from "vitest";
import { A, B, NOW, TODAY, tasteDb, tastePorts, tasteTables } from "@/tests/helpers/taste-fixture";

vi.mock("server-only", () => ({}));
const { computeTaste, DEFAULT_TASTE_PORTS } = await import("@/lib/server/taste-admission");

const counted = async (marks: { user_id: string; name_norm: string; status: string }[]) => {
  const tables = { ...tasteTables(), food_membership_revisions: marks };
  const ports = { ...tastePorts(tables), avoid: DEFAULT_TASTE_PORTS.avoid };
  const { response } = await computeTaste(tasteDb(tables).client, A, TODAY, ports, NOW);
  return response.items.map((item) => item.name);
};
const bananas = (names: string[]) => names.filter((name) => /banana/i.test(name));

it("drops a logged food whose name alone is marked Avoid, for that account only", async () => {
  expect(bananas(await counted([]))).not.toEqual([]);
  expect(bananas(await counted([{ user_id: B, name_norm: "bananas", status: "avoid" }]))).not.toEqual([]);
  const mine = await counted([{ user_id: A, name_norm: "bananas", status: "avoid" }]);
  expect(bananas(mine)).toEqual([]);
  expect(mine.length).toBeGreaterThan(0);
});

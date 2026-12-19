import { expect, it } from "vitest";
import { ID_BATCH, readByDateChunks, readByIdBatches, ROW_CAP } from "@/lib/server/date-chunks";
const DAY_MS = 86_400_000;
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const table = (perDay: (date: string) => number) => {
  const calls: [string, string][] = [];
  return { calls, fetch: async (from: string, to: string) => {
    calls.push([from, to]);
    const rows: { date: string; n: number }[] = [];
    for (let d = dayOf(from); d <= dayOf(to); d += 1) {
      const date = new Date(d * DAY_MS).toISOString().slice(0, 10);
      for (let n = 0; n < perDay(date); n += 1) rows.push({ date, n });
    }
    return rows.slice(0, ROW_CAP);
  } };
};
it("readByDateChunks reads five years, splits full windows, and refuses a full single day", async () => {
  const rows = await readByDateChunks("2021-10-05", "2026-10-04", table(() => 1).fetch);
  expect([rows.length, new Set(rows.map((r) => r.date)).size, rows.at(-1)?.date])
    .toEqual([dayOf("2026-10-04") - dayOf("2021-10-05") + 1, rows.length, "2026-10-04"]);
  const dense = table(() => 7);
  expect(await readByDateChunks("2026-01-01", "2026-06-29", dense.fetch)).toHaveLength(180 * 7);
  expect(dense.calls.length).toBeGreaterThan(1);
  await expect(readByDateChunks("2026-02-01", "2026-03-31", table((d) => (d === "2026-03-01" ? ROW_CAP : 1)).fetch))
    .rejects.toThrow(/truncate/);
});
it("readByIdBatches batches ids, splits full batches, and refuses one id filling the cap", async () => {
  const [c1, c2]: [number[], number[]] = [[], []];
  const ids = Array.from({ length: 250 }, (_, i) => `id-${i % 230}`);
  const r1 = await readByIdBatches(ids, async (b) => { c1.push(b.length); return b.map((id) => ({ id })); });
  const r2 = await readByIdBatches(["a", "b", "c", "d"], async (b) => {
    c2.push(b.length);
    return b.flatMap((id) => Array.from({ length: 400 }, (_, n) => ({ id, n }))).slice(0, ROW_CAP);
  });
  expect([r1.length, c1, r2.length, c2]).toEqual([230, [ID_BATCH, ID_BATCH, 30], 1600, [4, 2, 2]]);
  await expect(readByIdBatches(["a"], async () => Array.from({ length: ROW_CAP }, () => ({}))))
    .rejects.toThrow(/refusing to truncate/);
});

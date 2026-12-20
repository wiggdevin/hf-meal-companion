/** @vitest-environment jsdom */
import { beforeEach, expect, it } from "vitest";
import { holdLogIntent, takeHeldLogIntent } from "@/lib/log/held-log-intent";

beforeEach(() => window.sessionStorage.clear());
it("takes a held /log request once, expires after 30 min, and drops unknown/malformed values", () => {
  holdLogIntent({ mode: "voice", slot: "meal-2" }, 1_000);
  expect([takeHeldLogIntent(2_000), takeHeldLogIntent(2_000)]).toEqual([{ mode: "voice", slot: "meal-2" }, null]);
  holdLogIntent({ mode: "voice", slot: null }, 0);
  expect(takeHeldLogIntent(30 * 60_000 + 1)).toBeNull();
  window.sessionStorage.setItem("smc:device:log-intent", JSON.stringify({ mode: "fax", slot: "x", at: 0 }));
  expect(takeHeldLogIntent(1)).toEqual({ mode: null, slot: null });
  window.sessionStorage.setItem("smc:device:log-intent", "{not json");
  expect(takeHeldLogIntent(1)).toBeNull();
});

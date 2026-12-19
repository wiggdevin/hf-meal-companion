/** Body-data card visibility and healthConnectionStatus labels. */
import { describe, expect, it } from "vitest";
import { healthConnectionStatus } from "@/components/settings/HealthConnectionsSection";
import { bodyDataCard } from "@/lib/health-client";
import type { DailyHealthResponse } from "@/lib/health/contract";

describe("Body-data card and healthConnectionStatus", () => {
  type Source = DailyHealthResponse["sources"][number];
  const daily = { sources: [{ id: "s1" }, { id: "s2" }] } as unknown as DailyHealthResponse;
  const AT = "2026-09-12T00:00:00Z";
  const card = (res: DailyHealthResponse | null, offline: boolean, disabled: boolean, fetchedAt: string | null = AT) =>
    bodyDataCard({ response: res, fetchedAt, offline, disabled });
  const source = (over: Partial<Source> = {}): Source =>
    ({ id: "oura-1", kind: "oura", device_label: "Oura Ring", last_received_at: null, revoked: false, ...over });
  const now = new Date("2026-09-20T12:00:00.000Z");

  it("gates Body-data visibility, error state, source count, offline state, and profile editing", () => {
    expect([card(null, false, true, null).hidden, card(daily, false, true).hidden]).toEqual([true, true]);
    const err = card(null, true, false, null);
    expect(err).toMatchObject({ hidden: false, canManage: false, canEditProfile: false });
    expect(err.caption).toMatch(/connection/); expect(err.caption).not.toBe("Loading…");
    expect(bodyDataCard(null)).toEqual({ hidden: false, caption: "Loading…", canManage: false, canEditProfile: false });
    expect(card(daily, false, false)).toEqual({ hidden: false, caption: "2 sources", canManage: true, canEditProfile: true });
    const offline = card(daily, true, false);
    expect(offline.caption).toMatch(/^2 sources · offline/);
    expect(offline).toMatchObject({ canManage: false, canEditProfile: true });
    expect([bodyDataCard(null).canEditProfile, card(null, true, false, null).canEditProfile,
      card(daily, false, true).canEditProfile]).toEqual([false, false, false]);
  });
  it.each([
    ["Not available yet", [source()], true], ["Not linked", [source({ revoked: true })], false],
    ["Linked · waiting for first sync", [source()], false],
    ["Linked · last sync 30 min ago", [source({ id: "old", last_received_at: "2026-09-20T10:00:00.000Z" }),
      source({ id: "new", last_received_at: "2026-09-20T11:30:00.000Z" })], false],
  ])("healthConnectionStatus shows %j", (expected, sources, disabled) => {
    expect(healthConnectionStatus("oura", sources, disabled, now)).toBe(expected);
  });
});

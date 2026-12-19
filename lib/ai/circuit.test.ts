import { describe, expect, it, vi } from "vitest";
import { fakeAdmin, type CircuitRow } from "@/tests/helpers/coloc/lib/ai/_harness";

const now = () => new Date().toISOString();
const old = () => new Date(Date.now() - 11 * 60 * 1000).toISOString();
const many = (count: number, status: string, at: string, provider = "google", model_id?: string): CircuitRow[] =>
  Array.from({ length: count }, () => ({ provider, model_id, status, created_at: at }));

describe("circuit breaker durability across cold starts", () => {
  it("keeps a provider's circuit open after a fresh module instance", async () => {
    const admin = fakeAdmin({ rows: many(5, "error", now()) }).client;
    const first = await import("./circuit");
    await expect(first.assertCircuitClosed(admin as never, "google"))
      .rejects.toThrow("circuit open for google: 5 failures in the last 10 minutes");
    vi.resetModules();
    const second = await import("./circuit");
    await expect(second.assertCircuitClosed(admin as never, "google"))
      .rejects.toThrow("circuit open for google: 5 failures in the last 10 minutes");
  });

  it("stays closed outside the ten-minute window or on schema_invalid replies", async () => {
    const { assertCircuitClosed } = await import("./circuit");
    await expect(assertCircuitClosed(fakeAdmin({ rows: many(5, "error", old()) }).client as never, "google"))
      .resolves.toBeUndefined();
    await expect(assertCircuitClosed(fakeAdmin({ rows: many(6, "schema_invalid", now()) }).client as never, "google"))
      .resolves.toBeUndefined();
    const down = ["provider_error", "timeout", "error", "provider_error", "timeout"]
      .map((status) => ({ provider: "google", status, created_at: now() }));
    await expect(assertCircuitClosed(fakeAdmin({ rows: down }).client as never, "google"))
      .rejects.toThrow(/circuit open/);
  });

  it.each([
    ["ordinary failures stay per model", many(5, "timeout", now(), "google", "gemini-3.8-flash"),
      "google", "gemini-3.8-flash", "circuit open for google gemini-3.8-flash", "gemini-3.6-flash"],
    ["non-Google permission_denied stays per model",
      many(1, "permission_denied", now(), "openrouter", "google/gemini-2.5-flash"),
      "openrouter", "google/gemini-2.5-flash", "circuit open for openrouter google/gemini-2.5-flash",
      "google/gemini-3-flash-preview"],
  ])("%s", async (_label, rows, provider, tripped, msg, unaffected) => {
    const { assertCircuitClosed } = await import("./circuit");
    const admin = fakeAdmin({ rows }).client as never;
    await expect(assertCircuitClosed(admin, provider, tripped)).rejects.toThrow(msg);
    await expect(assertCircuitClosed(admin, provider, unaffected)).resolves.toBeUndefined();
  });

  it.each([
    ["same Google model", "gemini-3.8-flash", now(), true],
    ["other Google model", "gemini-3.6-flash", now(), true],
    ["stale permission_denied outside window", "gemini-3.8-flash", old(), false],
  ])("Google permission_denied on %s", async (_label, targetModel, at, opens) => {
    const { assertCircuitClosed } = await import("./circuit");
    const rows = many(1, "permission_denied", at, "google", "gemini-3.8-flash");
    const check = assertCircuitClosed(fakeAdmin({ rows }).client as never, "google", targetModel);
    if (opens) {
      await expect(check).rejects.toThrow(`circuit open for google ${targetModel}: the provider denied this project's access`);
    } else {
      await expect(check).resolves.toBeUndefined();
    }
  });
});

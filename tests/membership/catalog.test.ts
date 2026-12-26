/** Plan catalog and configuration: off by default, the server picks the price, unknown prices refused. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PAID_TIERS, PLANS, featuresFor, isPaidTier } from "@/lib/billing/catalog";
import { acceptsProviderMode, membershipEnabled, priceForTier, tierForPrice, type BillingEnv } from "@/lib/billing/config";

const ON: BillingEnv = { MEMBERSHIP_ENABLED: "1", STRIPE_PRICE_INDIVIDUAL: "price_testIndividual" };

afterEach(() => vi.unstubAllEnvs());

describe("the switch", () => {
  it.each([undefined, "", "0", "true", "yes", " 1"])("is off for %j", (value) => {
    const env = { ...ON, MEMBERSHIP_ENABLED: value };
    expect(membershipEnabled(env)).toBe(false);
    expect(priceForTier("individual", env)).toBeNull();
    expect(tierForPrice("price_testIndividual", env)).toBeNull();
  });

  it("is on only for exactly 1 in a named environment, and never in a preview", () => {
    for (const VERCEL_ENV of [undefined, "", "development", "production"]) {
      expect(membershipEnabled({ ...ON, VERCEL_ENV })).toBe(true);
    }
    for (const VERCEL_ENV of ["preview", "staging", "Production"]) {
      expect(membershipEnabled({ ...ON, VERCEL_ENV })).toBe(false);
    }
    expect(priceForTier("individual", { ...ON, VERCEL_ENV: "preview" })).toBeNull();
  });

  it("reads the server environment by default", () => {
    vi.stubEnv("MEMBERSHIP_ENABLED", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("STRIPE_PRICE_INDIVIDUAL", "price_testIndividual");
    expect(membershipEnabled()).toBe(false);
    expect(priceForTier("individual")).toBeNull();
    vi.stubEnv("MEMBERSHIP_ENABLED", "1");
    expect(priceForTier("individual")).toBe("price_testIndividual");
  });
});

describe("price selection", () => {
  it("gives the configured price for the tier and maps it back", () => {
    expect(priceForTier("individual", ON)).toBe("price_testIndividual");
    expect(tierForPrice("price_testIndividual", ON)).toBe("individual");
  });

  it.each(["free", "Individual", "enterprise", "toString", "", null, undefined, 1, ["individual"], "price_testIndividual"])(
    "refuses the tier %j", (tier) => {
      expect(isPaidTier(tier)).toBe(false);
      expect(priceForTier(tier, ON)).toBeNull();
    });

  it.each(["price_other", "", "price_testindividual", "price_testIndividual ", "null"])("refuses the unknown price %j", (ref) => {
    expect(tierForPrice(ref, ON)).toBeNull();
  });

  it.each([null, undefined, "", 0, false, {}, ["price_testIndividual"]])("gives no tier for the value %j, on or off", (ref) => {
    for (const env of [ON, {}, { MEMBERSHIP_ENABLED: "1" }, { ...ON, VERCEL_ENV: "preview" }]) {
      expect(tierForPrice(ref, env)).toBeNull();
    }
  });

  it.each([undefined, "", "  ", "prod_abc", "price_", "price_a b", "12.34"])("sells nothing when the price is %j", (value) => {
    const env = { ...ON, STRIPE_PRICE_INDIVIDUAL: value };
    expect(priceForTier("individual", env)).toBeNull();
    expect(tierForPrice(value, env)).toBeNull();
  });

  it("keeps household closed even with a price", () => {
    const env = { ...ON, STRIPE_PRICE_HOUSEHOLD: "price_testHousehold" };
    expect(PLANS.household.offered).toBe(false);
    expect(priceForTier("household", env)).toBeNull();
    expect(tierForPrice("price_testHousehold", env)).toBeNull();
    expect(priceForTier("individual", env)).toBe("price_testIndividual");
  });

  it("refuses one price configured for two tiers", () => {
    const env = { ...ON, STRIPE_PRICE_HOUSEHOLD: "price_testIndividual" };
    expect(priceForTier("individual", env)).toBeNull();
    expect(tierForPrice("price_testIndividual", env)).toBeNull();
  });
});

describe("provider mode", () => {
  it("takes live objects in production only, test objects in development only, and neither elsewhere", () => {
    expect(acceptsProviderMode(true, { VERCEL_ENV: "production" })).toBe(true);
    expect(acceptsProviderMode(false, { VERCEL_ENV: "production" })).toBe(false);
    for (const env of [{}, { VERCEL_ENV: "development" }]) {
      expect(acceptsProviderMode(true, env)).toBe(false);
      expect(acceptsProviderMode(false, env)).toBe(true);
    }
    for (const env of [{ VERCEL_ENV: "preview" }, { VERCEL_ENV: "staging" }]) {
      expect(acceptsProviderMode(true, env)).toBe(false);
      expect(acceptsProviderMode(false, env)).toBe(false);
    }
  });
});

describe("the feature map", () => {
  it("gives free accounts no paid feature and every paid tier at least one", () => {
    expect(featuresFor("free")).toEqual([]);
    expect(featuresFor("individual")).toEqual(["advanced_reports"]);
    for (const tier of PAID_TIERS) expect(featuresFor(tier).length).toBeGreaterThan(0);
  });

  it("holds no provider id, key or amount in the source", () => {
    for (const file of ["contracts", "catalog", "config"]) {
      const source = readFileSync(`lib/billing/${file}.ts`, "utf8");
      expect(source).not.toMatch(/price_(?=\w*\d)\w+|prod_[A-Za-z0-9]|sk_(live|test)|whsec_|\$\d|\d+\.\d{2}/);
    }
  });
});

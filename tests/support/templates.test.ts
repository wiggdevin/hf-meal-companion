import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REPLY_TEMPLATES, approvedTemplate, approvedTemplates } from "@/lib/server/support/templates";

afterEach(() => vi.unstubAllEnvs());

describe("reply templates", () => {
  it("offers nothing until a template is approved by its exact reference", () => {
    for (const SUPPORT_REPLY_TEMPLATES of [undefined, "", " , ", "billing_overview", "billing_overview.v2", "toString", "*"]) {
      expect(approvedTemplates({ SUPPORT_REPLY_TEMPLATES }), String(SUPPORT_REPLY_TEMPLATES)).toEqual({});
    }
    expect(approvedTemplate("billing_overview.v1", {})).toBeNull();
    expect(approvedTemplate("toString", { SUPPORT_REPLY_TEMPLATES: "toString" })).toBeNull();
    const env = { SUPPORT_REPLY_TEMPLATES: "billing_overview.v1, cancellation_how_to.v1,gone.v1" };
    expect(approvedTemplates(env)).toEqual({ billing: ["billing_overview.v1"], cancellation: ["cancellation_how_to.v1"] });
    expect(approvedTemplate("technical_first_steps.v1", env)).toBeNull();
  });

  it("never changes a text behind an approved reference: a new text needs a new version", () => {
    const hashes = Object.fromEntries(Object.entries(REPLY_TEMPLATES).map(([ref, { category, subject, text }]) =>
      [ref, createHash("sha256").update(JSON.stringify([category, subject, text])).digest("hex").slice(0, 16)]));
    expect(hashes).toEqual({
      "account_access_sign_in.v1": "82436cd57b6ccf22", "billing_overview.v1": "5873f45ba25f7f23",
      "cancellation_how_to.v1": "9235991137b26c36", "technical_first_steps.v1": "a6dff4b8f6d3258d",
    });
  });

  it.each(Object.entries(REPLY_TEMPLATES))("%s has a storable name and makes no promise about money or health", (ref, { subject, text }) => {
    expect(ref).toMatch(/^[a-z][a-z0-9_]{0,59}\.v[0-9]{1,4}$/);
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject + text).not.toMatch(/[$€£{}]|refund|money back|free of charge|guarantee|doctor|medic|health|diet|calori|allerg/i);
  });
});

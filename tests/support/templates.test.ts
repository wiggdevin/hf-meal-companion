import { afterEach, describe, expect, it, vi } from "vitest";
import { REPLY_TEMPLATES, approvedTemplate, approvedTemplates, approvedTexts, templateHash } from "@/lib/server/support/templates";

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

  it("counts only the newest approved revision, by number", () => {
    const [a, b] = Object.values(REPLY_TEMPLATES), all = { "x.v2": a!, "x.v10": b!, "x.v11": a!, "xy.v12": a! };
    const refs = (SUPPORT_REPLY_TEMPLATES: string) => approvedTexts({ SUPPORT_REPLY_TEMPLATES }, all).map((t) => [t.ref, t.revision]);
    expect(refs("x.v2,x.v10,xy.v12")).toEqual([["x.v10", 10], ["xy.v12", 12]]);
    expect(refs("x.v2")).toEqual([["x.v2", 2]]);
  });

  it("never changes a text behind an approved reference: a new text needs a new version", () => {
    const hashes = Object.fromEntries(Object.entries(REPLY_TEMPLATES).map(([ref, template]) => [ref, templateHash(template).slice(0, 16)]));
    expect(hashes).toEqual({
      "account_access_sign_in.v1": "82436cd57b6ccf22", "billing_overview.v1": "5873f45ba25f7f23",
      "cancellation_how_to.v1": "9235991137b26c36", "technical_first_steps.v1": "a6dff4b8f6d3258d",
    });
  });

  it.each(Object.entries(REPLY_TEMPLATES))("%s has a storable name and makes no promise about money or health", (ref, { subject, text }) => {
    expect(ref).toMatch(/^[a-z][a-z0-9_]{0,59}\.v[0-9]{1,4}$/);
    expect(subject).not.toMatch(/[\r\n]/);
    // The reader of the list refuses anything longer, or more than twenty templates.
    expect([subject.length <= 200, text.length <= 4000, Object.keys(REPLY_TEMPLATES).length <= 20]).toEqual([true, true, true]);
    expect(subject + text).not.toMatch(/[$€£{}]|refund|money back|free of charge|guarantee|doctor|medic|health|diet|calori|allerg/i);
  });
});

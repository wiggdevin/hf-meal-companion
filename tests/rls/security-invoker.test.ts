import { describe, expect, it } from "vitest";
import { HAS_BRANCH, adminClient } from "../helpers/supabase";

describe.skipIf(!HAS_BRANCH)("views are security_invoker", () => {
  it("every public view reports security_invoker=true, including weigh_ins", async () => {
    const { data, error } = await adminClient().rpc("test_view_options");
    expect(error).toBeNull();
    const views = (data ?? []) as { view_name: string; options: string[] }[];
    expect(views.length).toBeGreaterThan(0);
    for (const v of views) expect(v.options, `${v.view_name} is not security_invoker`).toContain("security_invoker=true");
    expect(views.map((v) => v.view_name)).toContain("weigh_ins");
  });
});

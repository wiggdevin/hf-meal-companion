// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RuleReviewCard from "./RuleReviewCard";
import { attr, btn, qbtn, qrole, role } from "@/tests/helpers/coloc/components/_helpers-b";

const submitted = vi.hoisted(() => vi.fn(async () => ({ status: "ok" as const,
  review: { required: false, candidateAllergens: [], candidateCategories: [], rev: 4 } })));
const loaded = vi.hoisted(() => vi.fn(async () => null as unknown));
vi.mock("@/lib/rule-review-client", () => ({ loadRuleReview: loaded, submitRuleReview: submitted }));
afterEach(cleanup);
const group = (name: string) => within(role("group", name));

describe("historical rule review card", () => {
  it("requires an explicit choice before saving once and refreshes the rule list on conflict", async () => {
    submitted.mockClear();
    render(<RuleReviewCard initial={{ required: true, candidateAllergens: ["gluten"],
      candidateCategories: ["beans"], rev: 3 }} />);
    const save = btn("Save my choices"), gluten = group("Gluten choice"), beans = group("Beans and pulses choice");
    expect([save.hasAttribute("disabled"), attr(gluten.getByRole("button", { name: "Keep" }), "aria-pressed"),
      attr(beans.getByRole("button", { name: "Remove" }), "aria-pressed")]).toEqual([true, "false", "false"]);
    fireEvent.click(gluten.getByRole("button", { name: "Keep" }));
    expect(save.hasAttribute("disabled")).toBe(true);
    fireEvent.click(beans.getByRole("button", { name: "Remove" }));
    expect(save.hasAttribute("disabled")).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(submitted).toHaveBeenCalledWith({ allergens: { gluten: "keep" }, categories: { beans: "remove" } }, 3));
    expect(qbtn("Save my choices")).toBeNull();
    cleanup();
    submitted.mockResolvedValueOnce({ status: "conflict" } as never);
    loaded.mockResolvedValueOnce({ required: false, candidateAllergens: [], candidateCategories: [], rev: 4 });
    const completed = vi.fn();
    render(<RuleReviewCard initial={{ required: true, candidateAllergens: ["gluten"], candidateCategories: [], rev: 3 }}
      onCompleted={completed} />);
    fireEvent.click(group("Gluten choice").getByRole("button", { name: "Keep" }));
    fireEvent.click(btn("Save my choices"));
    await waitFor(() => expect(completed).toHaveBeenCalledTimes(1));
    expect(qrole("region", "Review food rules")).toBeNull();
  });
});

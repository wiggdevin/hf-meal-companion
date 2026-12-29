import { expect, it } from "vitest";
import { RULE_REVIEW_SUGGEST_MESSAGE } from "@/lib/coach/suggest-messages";
import { TASTE_RULE_REVIEW_COPY } from "@/lib/foods/taste-client";

// The rule review is in Foods, under Avoids. Settings has no editor for it.
it("sends the person to the place that has the rule review", () => {
  for (const copy of [RULE_REVIEW_SUGGEST_MESSAGE, TASTE_RULE_REVIEW_COPY]) expect(copy).toContain("in Foods › Avoids");
});

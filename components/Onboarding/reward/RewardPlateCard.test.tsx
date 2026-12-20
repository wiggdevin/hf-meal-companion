// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RewardPlateCard from "./RewardPlateCard";
import { qTid, tap, tid } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

afterEach(cleanup);
const TARGETS = { training: { kcal: 2400, protein: 180, carbs: 240, fat: 80 }, rest: { kcal: 2000, protein: 180, carbs: 160, fat: 70 } };
const FOODS = [{ id: "chicken-breast", name: "Chicken breast", role: "protein" as const },
  { id: "rice-white", name: "White rice", role: "carb" as const }];

describe("RewardPlateCard", () => {
  it("renders preparing, ready (no numbers), and explicit numbers shown toggle", () => {
    const onToggle = vi.fn();
    const { rerender } = render(<RewardPlateCard targets={null} lovedFoods={[]} showNumbers={false} onToggleNumbers={onToggle} />);
    expect([Boolean(tid("reward-plate-preparing")), screen.queryByText(/kcal/)]).toEqual([true, null]);
    rerender(<RewardPlateCard targets={TARGETS} lovedFoods={FOODS} showNumbers={false} onToggleNumbers={onToggle} />);
    screen.getByText("Foods you’ll see in your plan"); screen.getByText("Chicken breast");
    expect([screen.queryByText(/tomorrow|breakfast/i), qTid("reward-plate-numbers"), screen.queryByText(/kcal/)])
      .toEqual([null, null, null]);
    rerender(<RewardPlateCard targets={TARGETS} lovedFoods={FOODS} showNumbers onToggleNumbers={onToggle} />);
    tid("reward-plate-numbers"); expect(screen.getByText("2,400").className).toContain("kcal");
    tap("Hide the numbers"); expect(onToggle).toHaveBeenCalledOnce();
  });
});

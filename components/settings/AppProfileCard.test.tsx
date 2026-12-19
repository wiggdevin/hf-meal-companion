// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings } from "@/lib/store";
import { btn, role } from "@/tests/helpers/coloc/components/_helpers-b";
import AppProfileCard from "./AppProfileCard";

const mocks = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: { getSession: mocks.getSession } }) }));
vi.mock("@/components/Onboarding/OnboardingFlow", () => ({
  default: ({ onFinished }: { onFinished?: () => void }) => (
    <div>Profile editor<button type="button" onClick={onFinished}>Finish editor</button></div>
  ),
}));
const full = { ...defaultSettings(), sex: "male" as const, birthYear: 1990, heightCm: 180,
  weightKg: 80, activityLevel: "moderate" as const, goal: "recomp" as const, mealsPerDay: 4 };
beforeEach(() => { mocks.getSession.mockResolvedValue({ data: { session: { user: { email: "devs@example.com" } } } }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Settings app profile card", () => {
  it("shows plan ready, opens profile flow on setup needed, and handles targets unavailable", async () => {
    render(<AppProfileCard settings={full} setup={false}
      training={{ kcal: 2150, protein: 150, carbs: 235, fat: 68 }}
      rest={{ kcal: 1980, protein: 150, carbs: 195, fat: 67 }} />);
    expect(await screen.findByText("devs@example.com")).toBeTruthy();
    expect([Boolean(role("heading", "Your profile")), screen.getByLabelText("Profile ready").textContent?.includes("D")])
      .toEqual([true, true]);
    for (const t of ["Plan ready", "Recomposition", "4 meals", "2,150", "1,980", "150", "Training day"]) {
      expect(screen.getByText(t)).toBeTruthy();
    }
    cleanup();
    render(<AppProfileCard settings={defaultSettings()} setup training={null} rest={null} />);
    await screen.findByText("devs@example.com");
    expect(screen.getByText("Setup needed")).toBeTruthy();
    fireEvent.click(btn("Finish profile"));
    expect(screen.getByText("Profile editor")).toBeTruthy();
    cleanup();
    render(<AppProfileCard settings={full} setup={false} training={null} rest={null} />);
    await screen.findByText("devs@example.com");
    expect([Boolean(screen.getByText("Targets unavailable")), screen.queryByText("Plan ready")]).toEqual([true, null]);
  });
});

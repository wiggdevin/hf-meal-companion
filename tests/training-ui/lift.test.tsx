// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { db, held } from "@/tests/fixtures/jados-health/training-devices";
import { button, chooseExercise, openTrain, sees, setUpScreen, tap, type } from "@/tests/fixtures/jados-health/training-screen";

setUpScreen();

describe("a lift", () => {
  it("starts with one tap and reaches the account", async () => {
    await openTrain();
    await tap("Start lift");
    await button("Finish lift");
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(1));
    await sees("Saved to your account.");
    expect((await held())[0].session.status).toBe("active");
  });

  it("records a set with one tap and starts the rest", async () => {
    await openTrain();
    await tap("Start lift");
    await chooseExercise("Squat");
    type("Weight", "60");
    type("Reps", "5");
    await tap("Complete set 1");
    await sees("Rest left");
    await button("Complete set 2");
    expect(screen.getByRole("timer", { name: "Rest left" }).textContent).toBe("1:30");
  });
});

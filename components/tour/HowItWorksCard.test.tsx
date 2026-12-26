// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import HowItWorksCard from "./HowItWorksCard";
import { clickBtn, qRole } from "@/tests/helpers/coloc/components/today/_test-helpers";

afterEach(cleanup);
describe("HowItWorksCard", () => {
  it("renders closed then open after a tap on its trigger", async () => {
    render(<HowItWorksCard />);
    expect(qRole("dialog")).toBeNull();
    clickBtn("How JADOS works");
    expect(await screen.findByRole("dialog", { name: "Meet JADOS" })).toBeTruthy();
  });
});

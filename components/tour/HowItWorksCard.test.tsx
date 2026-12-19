// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import HowItWorksCard from "./HowItWorksCard";
import { clickBtn, qRole, role } from "@/tests/helpers/coloc/components/today/_test-helpers";

afterEach(cleanup);
describe("HowItWorksCard", () => {
  it("renders closed then open after a tap on its trigger", () => {
    render(<HowItWorksCard />);
    expect(qRole("dialog")).toBeNull();
    clickBtn("Show me how it works");
    expect(role("dialog", "Meet JADOS")).toBeTruthy();
  });
});

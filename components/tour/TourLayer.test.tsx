// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import TourLayer from "./TourLayer";

vi.mock("@/components/tour/AppTour", () => { throw new Error("no connection"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("asks for the overview only when it opens, and closes when it does not load", async () => {
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  const onClose = vi.fn(), { rerender } = render(<TourLayer opening={null} onClose={onClose} />);
  expect(onClose).not.toHaveBeenCalled();
  rerender(<TourLayer opening={{ origin: null, returnFocusTo: null, seq: 1 }} onClose={onClose} />);
  await waitFor(() => expect(onClose).toHaveBeenCalledWith("error"));
});

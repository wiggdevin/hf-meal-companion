// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ScanReadySheet from "@/components/today/ScanReadySheet";

afterEach(cleanup);

describe("ScanReadySheet", () => {
  it("requests no camera until Scan is tapped and offers search instead", () => {
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
    const onScan = vi.fn(), onSearch = vi.fn();
    render(<ScanReadySheet onScan={onScan} onSearch={onSearch} onClose={vi.fn()} />);
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Scan" }));
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Search instead" }));
    expect(onSearch).toHaveBeenCalledTimes(1);
  });
});

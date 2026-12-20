import { describe, expect, it, vi } from "vitest";
import { RecordButton, classifyMicError, unsupportedCopy } from "./VoiceCapture";

const makeBtn = () => {
  const onPointerDown = vi.fn(), onPointerUp = vi.fn();
  return { onPointerDown, onPointerUp, el: RecordButton({ onPointerDown, onPointerUp, disabled: false }) };
};

describe("VoiceCapture", () => {
  it("handles keyboard start/stop and ignores repeats and non-activating keys", () => {
    const { el, onPointerDown, onPointerUp } = makeBtn(), preventDefault = vi.fn();
    expect([typeof el.props.onKeyDown, typeof el.props.onKeyUp]).toEqual(["function", "function"]);
    el.props.onKeyDown({ key: " ", repeat: false, preventDefault });
    el.props.onKeyDown({ key: "Enter", repeat: false, preventDefault: vi.fn() });
    el.props.onKeyDown({ key: "Enter", repeat: true, preventDefault: vi.fn() });
    el.props.onKeyDown({ key: "Tab", repeat: false, preventDefault: vi.fn() });
    el.props.onKeyUp({ key: " " });
    expect([preventDefault.mock.calls.length, onPointerDown.mock.calls.length, onPointerUp.mock.calls.length]).toEqual([1, 2, 1]);
  });

  it("classifies mic errors and keeps denied-permission copy distinct from unsupported", () => {
    const err = (name: string) => Object.assign(new Error(name), { name });
    expect([err("NotAllowedError"), err("NotFoundError"), new Error("boom"), undefined].map(classifyMicError))
      .toEqual(["permission-denied", "unsupported", "unsupported", "unsupported"]);
    expect(unsupportedCopy("permission-denied")).not.toBe(unsupportedCopy("unsupported"));
    expect(unsupportedCopy("permission-denied")).toMatch(/allow/i);
    expect(unsupportedCopy("unsupported")).toMatch(/will not record/i);
  });
});

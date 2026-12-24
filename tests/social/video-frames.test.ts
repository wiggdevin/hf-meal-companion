// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { extractVideoFrames } from "@/components/social/social-client";

afterEach(() => { vi.restoreAllMocks(); });

/** A clip whose real length is only known once it has been sought past its end. */
function clip(stated: number, real: number) {
  const seeks: number[] = [], create = document.createElement.bind(document);
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:clip" });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => {} });
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    if (tag === "canvas") return { getContext: () => ({ drawImage: () => {} }), toDataURL: () => `data:image/jpeg;base64,${seeks.length}` };
    if (tag !== "video") return create(tag);
    let at = 0; let duration = stated;
    const v = { videoWidth: 480, videoHeight: 640, onloadedmetadata: () => {}, onseeked: () => {},
      get duration() { return duration; }, get currentTime() { return at; },
      set currentTime(t: number) { seeks.push(t); if (t > real) duration = real; at = Math.min(t, real); queueMicrotask(() => v.onseeked()); },
      set src(_: string) { queueMicrotask(() => v.onloadedmetadata()); } };
    return v;
  }) as unknown as typeof document.createElement);
  return seeks;
}

it.each([Infinity, 0, NaN])("takes frames across the whole clip when its stated length is %s", async (stated) => {
  const seeks = clip(stated, 20);
  expect(await extractVideoFrames(new File(["v"], "clip.webm"), 3)).toHaveLength(3);
  expect(seeks.slice(1)).toEqual([2, 10, 17]);
});

it("does not search for a length the clip states", async () => {
  const seeks = clip(10, 10);
  await extractVideoFrames(new File(["v"], "clip.mp4"), 3);
  expect(seeks).toEqual([1, 5, 8.5]);
});

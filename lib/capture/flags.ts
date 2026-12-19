import { publicCaptureMethods } from "@/lib/capture/public-flags";

export type CaptureMethod = "text" | "voice" | "label" | "photo";
const KNOWN_METHODS: readonly CaptureMethod[] = ["text", "voice", "label", "photo"];

export function enabledMethods(raw?: string): CaptureMethod[] {
  const value = raw ?? process.env.CAPTURE_METHODS ?? publicCaptureMethods() ?? "";
  const requested = new Set(value.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean));
  return KNOWN_METHODS.filter((m) => requested.has(m));
}

export const isMethodEnabled = (method: CaptureMethod, raw?: string): boolean =>
  enabledMethods(raw).includes(method);

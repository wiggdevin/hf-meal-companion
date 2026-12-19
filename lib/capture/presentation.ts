/** Capture UI copy, labels, and entry metadata helpers (re-exported by lib/capture-client.ts). */
import { enabledMethods, type CaptureMethod } from "@/lib/capture/flags";
import { publicFeatureScan } from "@/lib/capture/public-flags";
import type { PolicyVerdict } from "@/lib/policy/constraints";
import type { SlotId } from "@/lib/types";
import { reasonLabel } from "@/lib/policy/reason-words";

export const LOW_CONFIDENCE = 0.6;
export const AUDIO_MIME_TYPES = ["audio/mp4", "audio/aac"] as const;
export const pickAudioMimeType = (isSupported: (type: string) => boolean): string | null =>
  AUDIO_MIME_TYPES.find((type) => isSupported(type)) ?? null;

export const CAPTURE_LABELS: Record<CaptureMethod, string> = {
  text: "Say or type a meal", voice: "Say a meal", label: "Scan a label", photo: "Photograph the plate",
};
export const SHORT_CAPTURE_LABELS: Record<CaptureMethod, string> = {
  text: "Say or type", voice: "Speak", label: "Label", photo: "Photo",
};
export type CaptureAction = { method: CaptureMethod; label: string };
export type CaptureMeta = { method: CaptureMethod; lowConfidence: boolean };
const CAPTURE_METHOD_SET = new Set<string>(["text", "voice", "label", "photo"]);

export function captureActions(env?: Record<string, string | undefined>): CaptureAction[] {
  const raw = env ? (env.CAPTURE_METHODS ?? env.NEXT_PUBLIC_CAPTURE_METHODS ?? "") : undefined;
  return enabledMethods(raw).map((method) => ({ method, label: CAPTURE_LABELS[method] }));
}

export const captureOverlayProps = (
  onCapture: (method: CaptureMethod) => void, onScan: () => void,
): { onCapture: (method: CaptureMethod) => void; onScan?: () => void } =>
  publicFeatureScan() ? { onCapture, onScan } : { onCapture };

export function policyCopy(policy: PolicyVerdict): string | null {
  if (policy.verdict === "allowed") return null;
  if (policy.verdict === "unverified") return "Not checked";
  const reason = policy.reason ?? "";
  if (reason.startsWith("allergen:")) return `Has ${reason.slice(9)}`;
  if (reason === "avoid_list") return "On your avoid list";
  if (reason.startsWith("category:")) {
    const category = reason.slice(9).replace(/_/g, " ");
    return category.charAt(0).toUpperCase() + category.slice(1);
  }
  return reasonLabel(reason, "Blocked");
}

export const spendNote = (spend: { usedToday: number; softCap: number }): string | undefined =>
  spend.softCap > 0 ? `${spend.usedToday} of ${spend.softCap} today` : undefined;

export function captureMetaFrom(row: Record<string, unknown> | null | undefined): CaptureMeta | null {
  const method = typeof row?.method === "string" ? row.method : "";
  if (!CAPTURE_METHOD_SET.has(method)) return null;
  const items = Array.isArray(row?.items) ? row.items : [];
  const lowConfidence = items.some((item) => {
    const c = typeof item === "object" && item !== null ? (item as Record<string, unknown>).confidence : null;
    return typeof c === "number" && c < LOW_CONFIDENCE;
  });
  return { method: method as CaptureMethod, lowConfidence };
}

export function slotForNow(slots: { slot: SlotId; time: string }[], nowMinutes: number): SlotId {
  let current: SlotId | null = null;
  for (const s of slots) {
    const [h, m] = s.time.split(":").map(Number);
    if (Number.isFinite(h) && Number.isFinite(m) && h * 60 + m <= nowMinutes) current = s.slot;
  }
  return current ?? slots[0]?.slot ?? "meal-1";
}

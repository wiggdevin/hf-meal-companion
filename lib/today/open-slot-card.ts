"use client";
/** Scrolls a slot's Today card into view, expands it if collapsed, and focuses its first control. */
import type { SlotId } from "@/lib/types";

export function openSlotCard(slot: SlotId): void {
  if (typeof document === "undefined") return;
  const group = document.querySelector<HTMLElement>(`[data-slot-card="${slot}"]`);
  if (!group) return;
  group.scrollIntoView({ behavior: "smooth", block: "center" });
  group.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
  const control = [...group.querySelectorAll<HTMLElement>("button, a[href], [tabindex]")]
    .find((el) => el.getAttribute("aria-hidden") !== "true" && !el.hasAttribute("disabled"));
  control?.focus({ preventScroll: true });
}

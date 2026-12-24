"use client";
/** Scrolls a slot's Today card into view, expands it if collapsed, and focuses its toggle, or its first visible control. */
import type { SlotId } from "@/lib/types";

const usable = (el: HTMLElement) =>
  el.tabIndex >= 0 && !el.hasAttribute("disabled") && !el.closest('[aria-hidden="true"], [inert]');

export function openSlotCard(slot: SlotId): void {
  if (typeof document === "undefined") return;
  const group = document.querySelector<HTMLElement>(`[data-slot-card="${slot}"]`);
  if (!group) return;
  const toggle = group.querySelector<HTMLElement>("[data-meal-actions] button[aria-expanded]");
  const closed = toggle?.getAttribute("aria-expanded") === "false";
  group.scrollIntoView({ behavior: closed ? "auto" : "smooth", block: "center" });
  if (closed) toggle?.click();
  (toggle ?? [...group.querySelectorAll<HTMLElement>("button, a[href], [tabindex]")].find(usable))?.focus({ preventScroll: true });
}

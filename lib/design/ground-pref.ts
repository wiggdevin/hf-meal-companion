import { type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { GROUND_DEVICE_KEY } from "./ground-boot";
import { DEFAULT_GROUND, toGroundId, type GroundId } from "./grounds";
import { themeColorFor } from "./theme-color";
const NAME = "ground";
export const GROUND_EVENT = "ground-changed";
export function readGround(h: AccountHandle): GroundId {
  const raw = readAccountItem(h, NAME);
  return toGroundId(raw) ?? DEFAULT_GROUND;
}
export function saveGround(h: AccountHandle, id: GroundId): void {
  writeAccountItem(h, NAME, id);
  applyGround(id);
}
export function applyGround(id: GroundId): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.ground = id;
  try { localStorage.setItem(GROUND_DEVICE_KEY, id); } catch { /* private mode: only the next cold start flashes */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", themeColorFor(id));
  window.dispatchEvent(new Event(GROUND_EVENT));
}
export function currentGround(): GroundId {
  if (typeof document === "undefined") return DEFAULT_GROUND;
  const raw = document.documentElement.dataset.ground;
  return toGroundId(raw) ?? DEFAULT_GROUND;
}

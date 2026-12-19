import { DEFAULT_GROUND, groundById, type GroundId } from "./grounds";
export const THEME_COLOR = groundById(DEFAULT_GROUND).base;
export function themeColorFor(id: GroundId): string {
  return groundById(id).base;
}

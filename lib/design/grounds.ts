export type GroundId = "white" | "black";
export type Ground = {
  id: GroundId;
  label: string;
  base: string;
  lift: string;
  shade: string;
};
export const GROUNDS: readonly Ground[] = [
  { id: "white", label: "White", base: "#ffffff", lift: "#ffffff", shade: "#ffffff" },
  { id: "black", label: "Black", base: "#000000", lift: "#000000", shade: "#000000" },
];
export const DEFAULT_GROUND: GroundId = "black";
export const LEGACY_GROUNDS: Readonly<Record<string, GroundId>> = {
  oat: "white", sage: "white", clay: "white", mist: "black",
};
export function isGroundId(value: unknown): value is GroundId {
  return GROUNDS.some((g) => g.id === value);
}
export function toGroundId(value: unknown): GroundId | null {
  if (isGroundId(value)) return value;
  return typeof value === "string" && Object.hasOwn(LEGACY_GROUNDS, value) ? LEGACY_GROUNDS[value] : null;
}
export function groundById(id: GroundId): Ground {
  return GROUNDS.find((g) => g.id === id) ?? GROUNDS[0];
}

import type { MascotKey } from "@/components/today/island/mascots";

/** Shop wearables anchored on 768 px content art, plus care scenes. */
export type Slot = "head" | "eyes" | "hands" | "legs" | "pin" | "care";
export type CareScene = "massage";
export type Place = { x: number; y: number; w: number; rotate?: number; mirror?: boolean };
export type ShopItem = {
  id: string; name: string; slot: Slot; price: number; art: string; aspect: number; places: Place[];
  fits?: Partial<Record<Exclude<MascotKey, "sprout">, Place[]>>;
  underLeaf?: boolean; clipToBody?: boolean; plural?: boolean; scene?: CareScene;
};

export const SLOTS: readonly { slot: Slot; label: string }[] = [
  { slot: "legs", label: "Legs" }, { slot: "hands", label: "Hands" }, { slot: "pin", label: "Pin" },
  { slot: "eyes", label: "Eyes" }, { slot: "head", label: "Head" },
];
export const LEAVES: Partial<Record<MascotKey, string>> = {
  sprout: "/pet/shop/sprout-leaf.webp", blueberry: "/pet/shop/blueberry-leaf.webp",
};

export const SHOP_ITEMS: readonly ShopItem[] = [
  { id: "leaf-pin", name: "Leaf pin", slot: "pin", price: 10, art: "/pet/shop/leaf-pin.webp", aspect: 1.714,
    places: [{ x: 500, y: 466, w: 64, rotate: 12 }],
    fits: { blueberry: [{ x: 600, y: 530, w: 60, rotate: 12 }], mushroom: [{ x: 508, y: 566, w: 52, rotate: 12 }],
      peapod: [{ x: 505, y: 468, w: 44, rotate: 12 }] } },
  { id: "mittens", name: "Mittens", plural: true, slot: "hands", price: 20, art: "/pet/shop/mitten.webp", aspect: 0.758,
    places: [{ x: 150, y: 492, w: 118, rotate: -18, mirror: true }, { x: 622, y: 484, w: 118, rotate: 18 }],
    fits: {
      blueberry: [{ x: 82, y: 566, w: 104, rotate: -8, mirror: true }, { x: 688, y: 566, w: 104, rotate: 8 }],
      mushroom: [{ x: 166, y: 562, w: 88, rotate: -10, mirror: true }, { x: 600, y: 562, w: 88, rotate: 10 }],
      peapod: [{ x: 204, y: 516, w: 76, rotate: -10, mirror: true }, { x: 566, y: 516, w: 76, rotate: 10 }],
    } },
  { id: "bucket-hat", name: "Bucket hat", slot: "head", price: 25, art: "/pet/shop/bucket-hat.webp", aspect: 1.648,
    places: [{ x: 384, y: 176, w: 330, rotate: -6 }], underLeaf: true,
    fits: { blueberry: [{ x: 384, y: 212, w: 420, rotate: -6 }], mushroom: [{ x: 384, y: 108, w: 360, rotate: -6 }] } },
  { id: "knitted-hat", name: "Knitted hat", slot: "head", price: 25, art: "/pet/shop/knitted-hat.webp", aspect: 1.005,
    places: [{ x: 384, y: 146, w: 292 }], underLeaf: true,
    fits: { blueberry: [{ x: 384, y: 212, w: 380 }], mushroom: [{ x: 384, y: 128, w: 280 }] } },
  { id: "glasses", name: "Round glasses", plural: true, slot: "eyes", price: 30, art: "/pet/shop/glasses.webp", aspect: 2.56,
    places: [{ x: 420, y: 362, w: 300 }],
    fits: { blueberry: [{ x: 382, y: 436, w: 460 }], mushroom: [{ x: 381, y: 491, w: 305 }], peapod: [{ x: 368, y: 272, w: 142 }] } },
  { id: "sunglasses", name: "Sunglasses", plural: true, slot: "eyes", price: 35, art: "/pet/shop/sunglasses.webp", aspect: 2.233,
    places: [{ x: 420, y: 362, w: 310 }],
    fits: { blueberry: [{ x: 382, y: 436, w: 475 }], mushroom: [{ x: 381, y: 491, w: 315 }], peapod: [{ x: 368, y: 272, w: 147 }] } },
  { id: "shorts", name: "Shorts", plural: true, slot: "legs", price: 40, art: "/pet/shop/shorts.webp", aspect: 1.6,
    places: [{ x: 386, y: 668, w: 520 }], clipToBody: true,
    fits: { blueberry: [{ x: 386, y: 715, w: 560 }], mushroom: [{ x: 383, y: 705, w: 480 }], peapod: [{ x: 384, y: 745, w: 430 }] } },
  { id: "massage", name: "Massage", slot: "care", price: 30, art: "/pet/care/massage-1.webp", aspect: 1.286,
    places: [], scene: "massage" },
];

export const itemById = (id: string): ShopItem | undefined => SHOP_ITEMS.find((item) => item.id === id);
export function placesFor(item: ShopItem, mascot: MascotKey): readonly Place[] | null {
  if (item.scene) return null;
  const places = mascot === "sprout" ? item.places : item.fits?.[mascot];
  return places?.length ? places : null;
}
export const canWear = (item: ShopItem, mascot: MascotKey): boolean => placesFor(item, mascot) !== null;
export const words = (item: ShopItem) =>
  ({ the: `the ${item.name.toLowerCase()}`, is: item.plural ? "are" : "is", it: item.plural ? "them" : "it" });

type LedgerKind = "day_recorded" | "day_complete" | "protein_goal" | "water_goal" | "weigh_in_week"
  | "five_day_week" | "purchase" | "reversal";
export const LEDGER_COPY: Record<LedgerKind, string> = {
  day_recorded: "A day recorded", day_complete: "Day marked complete", protein_goal: "Protein goal recorded",
  water_goal: "Water goal recorded", weigh_in_week: "Three weigh-in days", five_day_week: "Five days this week",
  purchase: "Bought", reversal: "A correction",
};
export type LedgerRow = { id: string; kind: LedgerKind; delta: number; localDate: string; status: "pending" | "settled" | "reversed"; itemId?: string };

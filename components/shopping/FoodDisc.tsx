import type { ComponentType } from "react";
import { Apple, Beef, Cookie, Croissant, CupSoda, Flame, Milk, Package, ShoppingBasket, Snowflake, SprayCan, Wheat } from "lucide-react";
import type { Aisle } from "@/lib/foods/aisle";
import { foodArt } from "@/lib/foods/food-art";

const ICONS: Readonly<Record<Aisle, ComponentType<{ size?: number }>>> = {
  produce: Apple, bakery: Croissant, protein: Beef, dairy_eggs: Milk, grains: Wheat, pantry: Package, spices_condiments: Flame,
  snacks: Cookie, drinks: CupSoda, frozen: Snowflake, household: SprayCan, other: ShoppingBasket,
};
/** The food's own picture when the app has one, else its section's icon. Decoration: the name always stands beside it. */
export default function FoodDisc({ name, aisle }: { name: string; aisle: Aisle }) {
  const art = foodArt(name), Icon = ICONS[aisle];
  return <span aria-hidden="true" className="food-disc">
    {/* eslint-disable-next-line @next/next/no-img-element -- a small bundled picture with no other size */}
    {art ? <img src={art} alt="" width={44} height={44} loading="lazy" decoding="async" /> : <Icon size={20} />}
  </span>;
}

"use client";
import { useMemo } from "react";
import { foodArt } from "@/lib/foods/food-art";
import { familyKey } from "@/lib/shopping/week/foods";
import type { Food } from "@/lib/foods";
import Button from "@/components/ui/Button";

const ART_MAX = 5;
/** Vegetables, fruit and rice: foods that few allergies or diets rule out. The page has not read the food rules yet. */
const BASICS = ["Broccoli", "Sweet potato", "Blueberries", "Green beans", "White rice", "Spinach", "Potato"];

/** Up to five pictures: the foods on the list, then the basics. Never one on Avoid. */
export function weekArt(listed: readonly string[], foods: readonly Pick<Food, "name" | "status">[]): string[] {
  const avoided = foods.filter((f) => f.status === "avoid").map((f) => f.name);
  const avoid = new Set(avoided.map(familyKey)), hidden = new Set(avoided.map(foodArt));
  const names = [...listed, ...BASICS].filter((n) => !avoid.has(familyKey(n)));
  return [...new Set(names.flatMap((n) => foodArt(n) ?? []))].filter((art) => !hidden.has(art)).slice(0, ART_MAX);
}
export type WeekCardProps = {
  total: number; left: number; storeName: string | null; art: readonly string[];
  onStart: () => void; onStore: () => void; onAddFoods: () => void;
  /** Set when a receipt can be read. It is offered when all is picked up: the person has it in the hand then. */ onReceipt?: () => void;
  /** The step that opens as soon as its list is read. Its button says so, and keeps the keyboard's place. */
  opening?: "foods" | "store" | "ready" | null;
};
const OPENING = "Opening…";

/** The first of the two sections: what is left, and one button that starts the shop. */
export default function WeekCard({ total, left, storeName, art, onStart, onStore, onAddFoods, onReceipt, opening = null }: WeekCardProps) {
  const foods = opening === "foods", toStore = opening !== null && !foods;
  const shopping = left > 0, done = total - left, share = total ? Math.round((done / total) * 100) : 0;
  const pictures = useMemo(() => art.slice(0,total || art.length).map((src, i) => (
    // eslint-disable-next-line @next/next/no-img-element -- small bundled pictures with no other size
    <img key={src} src={src} alt="" width={64} height={64} decoding="async" fetchPriority={i === 0 ? "high" : undefined}
      // Without a signal a picture that this phone never showed is not there: better none than a broken one.
      onError={(e) => { e.currentTarget.hidden = true; }} />)), [art,total]);
  return <section className="week-card" data-primary-card="week" aria-label="This week's groceries">
    {pictures.length > 0 && <div className="week-art" aria-hidden="true">{pictures}</div>}
    {shopping ? <>
      <h2>{left} left{storeName ? <span> at {storeName}</span> : null}</h2>
      <div className={done ? "week-bar" : "sr-only"} role="progressbar" aria-label="In your cart" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}
        aria-valuetext={`${done} of ${total} in your cart`}><span style={{ transform: `scaleX(${share / 100})` }} /></div>
      <Button variant="primary" size="lg" block aria-busy={toStore || undefined} onClick={onStore}>{toStore ? OPENING : storeName ? "Go or get it delivered" : "Find a store near me"}</Button>
      <button type="button" className="week-quiet tap" aria-busy={foods || undefined} onClick={onAddFoods}>{foods ? OPENING : "Add this week's foods"}</button>
    </> : <>
      <h2>{total ? "All picked up." : "Get this week's groceries"}</h2>
      <p>{total ? "Your kitchen has it now. " : ""}We pick foods from your meals and what you like, then find the store.</p>
      <Button variant="primary" size="lg" block aria-busy={foods || undefined} onClick={onStart}>{foods ? OPENING : "Get my groceries"}</Button>
      {total > 0 && onReceipt && <button type="button" className="week-quiet tap" aria-haspopup="dialog" onClick={onReceipt}>Add your receipt</button>}
    </>}
  </section>;
}

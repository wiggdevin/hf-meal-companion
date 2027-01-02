import type { AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { estimateList } from "@/lib/shopping/average/estimate";
import prices from "@/lib/shopping/average/prices.json";
import { listNote, type WeekFood } from "@/lib/shopping/week/foods";

const STORAGE = "weekly-grocery-estimates-v1", LIFE = 30 * 86_400_000;
type Quote = { key: string; cents: number; at: number };
type Food = { pickup?:boolean } & Pick<WeekFood, "key" | "name" | "amount" | "sources" | "meals" | "inKitchen">;
export function inputCents(raw: string): number | null {
  if (!/^(?:\d{1,5}(?:\.\d{0,2})?|\.\d{1,2})$/.test(raw.trim())) return null;
  return Math.round(Number(raw) * 100);
}
/** The person's quote is for a whole line, never stretched over another amount or cooking state. */
const quoteKey = (f: Food) => JSON.stringify([f.key, f.name, f.amount]);
export function readQuotes(account: AccountHandle, now = Date.now()): Quote[] {
  try {
    const rows: unknown = JSON.parse(readAccountItem(account, STORAGE) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((r) => r && typeof r.key === "string" && Number.isSafeInteger(r.cents) &&
      r.cents >= 0 && r.cents <= 9_999_999 && Number.isFinite(r.at) && r.at <= now && now - r.at < LIFE).slice(-200);
  } catch { return []; }
}
export function keepPrices(account: AccountHandle, foods: readonly Food[], fields: FormData, now = Date.now()) {
  const updated = new Map(readQuotes(account, now).map((r) => [r.key, r]));
  for (const [i, food] of foods.entries()) {
    const value = fields.get("price-" + i);
    if (food.inKitchen || !food.amount || typeof value !== "string") continue;
    const key = quoteKey(food);
    if (!value.trim()) { updated.delete(key); continue; }
    const cents = inputCents(value);
    if (cents === null) return "invalid";
    if (updated.get(key)?.cents !== cents) {
      updated.delete(key);
      updated.set(key, { key, cents, at: now });
    }
  }
  return writeAccountItem(account, STORAGE, JSON.stringify([...updated.values()].slice(-200))) ? "saved" : "failed";
}

export function pickupLines(pickups:readonly string[]):Food[]{
  return pickups.map((name,i)=>({key:"supplement:"+name+":"+pickups.slice(0,i).filter(n=>n===name).length,
    name,amount:"1 package",sources:[],meals:0,inKitchen:false,pickup:true}));
}
export function pricedBasket(foods: readonly Food[], quotes: readonly Quote[], pickups:readonly string[]=[]) {
  const saved = new Map(quotes.map((r) => [r.key, r.cents]));
  const lines = [...foods,...pickupLines(pickups)].map((food) => {
    const personal = food.amount ? saved.get(quoteKey(food)) : undefined;
    if(food.pickup)return {food,personal,average:null,cents:personal??null,assumed:false};
    const price = estimateList([{ name: food.name, note: listNote(food, true), grams: null, offered: true }], prices, null);
    const average = price.priced.length ? Math.round(price.total * 100) : null;
    return { food, personal, average, cents: personal ?? average, assumed: price.single.length > 0 && personal === undefined };
  });
  return {
    lines,
    missing: lines.filter((line) => line.cents === null).length,
    myCount: lines.filter((line) => line.personal !== undefined).length,
    subtotal: lines.reduce((sum, line) => sum + (line.cents ?? 0), 0),
  };
}

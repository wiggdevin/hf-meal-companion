"use client";
import { Check } from "lucide-react";
import type { KrogerCartState } from "@/components/shopping/flow/useKrogerCart";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import type { BasketItem } from "@/lib/shopping/kroger/contract";
import { priceOf } from "@/lib/shopping/kroger/price";
import { formatMoney } from "@/lib/shopping/labels";

const dollars = (amount: number) => formatMoney(amount, "USD");
const foods = (n: number) => `${n} ${n === 1 ? "food" : "foods"}`;

/** One product. Its name, size and price are as Kroger sent them. */
function ProductRow({ item, on, busy, onFlip }: { item: BasketItem; on: boolean; busy: boolean; onFlip: () => void }) {
  const price = dollars(priceOf(item) * item.quantity);
  const about = [`For ${item.food}`, item.size, item.quantity > 1 ? `${item.quantity} × ${dollars(priceOf(item))}` : null,
    item.sale !== null ? `on sale, was ${dollars(item.regular)}` : null, item.guess ? "check the amount" : null].filter(Boolean).join(" · ");
  return <li><button type="button" role="checkbox" aria-checked={on} disabled={busy} onClick={onFlip}
    aria-label={[item.product, about, price, item.check && "Check the label"].filter(Boolean).join(", ")}
    className="tap flex min-h-14 w-full items-center gap-3 rounded-2xl py-2 text-left">
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className={`text-body font-medium ${on ? "text-charcoal" : "text-muted"}`}>{item.product}</span>
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-tiny text-muted">{item.check && <Tag tone="yellow">Check the label</Tag>}{about}</span>
    </span>
    <span className="shrink-0 text-body font-semibold tabular-nums text-charcoal">{price}</span>
    <span aria-hidden="true" className="week-tick" data-on={on}>{on && <Check size={16} strokeWidth={2.6} />}</span>
  </button></li>;
}

/** The list as a cart at the person's own store: what it costs, and what was picked. The sheet's button adds it there. */
export default function KrogerCart({ cart, store }: { cart: KrogerCartState; store: string }) {
  const { phase, picked, total } = cart;
  if (phase.kind === "none") return null;
  const said = phase.kind === "loading" ? `Finding your foods at ${store}…` : phase.kind === "ready" && picked.length
    ? `About ${dollars(total)} for ${foods(picked.length)} at ${store}.` : "";
  return <div className="flex flex-col gap-2"><p role="status" className="sr-only">{said}</p><Shown cart={cart} store={store} /></div>;
}
function Shown({ cart, store }: { cart: KrogerCartState; store: string }) {
  const { phase, picked, total } = cart;
  if (phase.kind === "none") return null;
  if (phase.kind === "failed") return <Notice tone="error" title={phase.message} action={phase.wait ? undefined : { label: "Try again", onClick: cart.retry }} />;
  if (phase.kind === "loading") return <div aria-hidden="true" className="flex flex-col gap-2">
    <p className="m-0 text-caption text-muted">Finding your foods at {store}…</p><span className="week-ghost" /></div>;
  const { items, missing, notAsked, leftOut } = phase.basket, unsure = items.filter((i) => i.check).length, none = picked.length === 0;
  const rest = <>
    {missing.length > 0 && <p className="m-0 text-caption text-graphite">No match at {store}: {missing.join(", ")}.</p>}
    {notAsked.length > 0 && <p className="m-0 text-caption text-graphite">Look for these yourself: {notAsked.join(", ")}.</p>}
    {leftOut.length > 0 && <p className="m-0 text-caption text-graphite">Left out because of your food rules: {leftOut.join(", ")}.</p>}
  </>;
  if (!items.length) return <div className="flex flex-col gap-2">
    <Notice tone="neutral" title={missing.length + notAsked.length === 0 && leftOut.length > 0 ? "Your food rules leave out every food on this list." : `We found no product for these foods at ${store}.`}>
      You can still go there, or use another service.</Notice>{rest}</div>;
  return <section aria-label={`Your cart at ${store}`} className="flex flex-col gap-2">
    <div className="week-cart">
      <span className="flex min-w-0 flex-col">
        <span className="text-caption text-muted">{none ? `${foods(items.length)} to check` : foods(picked.length)} at {store}</span>
        {none ? <strong className="text-title font-semibold text-charcoal">Pick what goes in your cart</strong>
          : <strong className="numeral text-numeral-md text-charcoal">About {dollars(total)}</strong>}
      </span>
      <p className="m-0 text-caption text-muted">You sign in at Kroger, choose pickup or delivery, and pay there. Nothing is ordered before that.</p>
    </div>
    {unsure > 0 && <p className="m-0 text-caption text-graphite">Check the label of {unsure === 1 ? "1 product, then tick it" : `${unsure} products, then tick them`}. Kroger does not send us ingredients.</p>}
    <Disclosure title="See what we picked" count={items.length} variant="row" size="sm" keepMounted={false} defaultOpen={items.every((i) => i.check)}>
      <p className="m-0 pb-1 text-caption text-muted">The closest match to each food, at the lowest price. A better grade when it costs only a little more.</p>
      <ul className="m-0 flex list-none flex-col p-0">{items.map((item) =>
        <ProductRow key={item.upc} item={item} on={cart.isOn(item)} busy={cart.leaving} onFlip={() => cart.flip(item)} />)}</ul>
    </Disclosure>
    {rest}
  </section>;
}

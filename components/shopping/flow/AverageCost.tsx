"use client";
import type { AverageCostState } from "@/components/shopping/flow/useAverageCost";
import AutoHeight from "@/components/ui/AutoHeight";
import Disclosure from "@/components/ui/Disclosure";
import { formatMoney } from "@/lib/shopping/labels";
import type { StorePrice } from "@/lib/shopping/receipt/compare";
import { knownText, sourceText } from "@/lib/shopping/week/store-prices";

const when = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

/** What the list costs about: at the picked store when receipts say enough about it, else on average. The averages name no store, and the card says so. */
export default function AverageCost({ cost, here = null }: { cost: AverageCostState; /** What receipts say about the picked store. */ here?: StorePrice | null }) {
  const a = cost.answer, whole = a !== null && a.priced === a.foods, own = here !== null && here.total !== null ? here : null, dollars = (usd: number) => formatMoney(usd, "USD").replace(/\.00$/, "");
  return <AutoHeight>
    {cost.waiting && <span aria-hidden="true" className="week-ghost" />}
    {a && <section aria-label="About what it costs" className="week-cart">
      <span className="flex min-w-0 flex-col">
        <span className="text-caption text-muted">Estimated cost {own ? `at ${own.store}` : `in ${a.state ?? "the US"}`}</span>
        <strong className="numeral text-numeral-md text-charcoal">About {dollars(own?.total ?? a.total)}</strong>
      </span>
      <p className="m-0 text-caption text-graphite">For {a.foods === 1 ? "1 food" : whole ? `all ${a.foods} foods` : `${a.priced} of your ${a.foods} foods`}. {own ? `This is an estimate from receipts. The average in ${a.state ?? "the US"} is about ${dollars(a.total)}.`
        : `This is an estimate from US average prices${a.state ? `, adjusted to ${a.state}` : ""}. Your store will differ.`}</p>
      <Disclosure title="How we estimate this" variant="row" size="sm" keepMounted={false}>
        <div className="flex flex-col gap-2 text-caption text-muted">
          {own && <p className="m-0 text-graphite">{sourceText([own])} {knownText(own, a.priced)}</p>}
          {a.unpriced.length > 0 && <p className="m-0 text-graphite">Not in the total: {a.unpriced.join(", ")}.</p>}
          {a.single.length > 0 && <p className="m-0 text-graphite">Counted as one pack, one piece or one pound, because we cannot tell how much you need: {a.single.join(", ")}.</p>}
          <p className="m-0">US average prices before tax{a.month === null ? "" : `, up to ${when(`${a.month}-15`, { month: "long", year: "numeric" })}: US Bureau of Labor Statistics`}
            {a.produceYear === null ? "." : `${a.month === null ? " for fruit, vegetables and juice" : ". Some fruit, vegetables and juice"}, ${a.produceYear}: US Department of Agriculture.`}</p>
          {a.levelYear !== null && <p className="m-0">Adjusted with the price level of all goods in {a.state}, not only food, {a.levelYear}: US Bureau of Economic Analysis.</p>}
          <p className="m-0">Read on {when(a.readOn, { month: "short", day: "numeric", year: "numeric" })}.{a.month !== null && " BLS.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS.gov."}</p>
        </div>
      </Disclosure>
    </section>}
  </AutoHeight>;
}

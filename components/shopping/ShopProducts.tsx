"use client";
/** Products from online shops that the coach looked for. The phone asks the shops, so the prices are those of now, and a tap opens the page of the shop. */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, ShoppingBag } from "lucide-react";
import Button, { buttonClasses } from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { FRESH_MS, type ProductsBlockV1 } from "@/lib/coach/blocks/products";
import { accountHandle, isCurrent } from "@/lib/device/account";
import { askShops, labelLine, limitOf, priceOf, SHOPS_FAILED } from "@/lib/shopping/products-client";
import type { ProductAnswer, ProductHit, ProductQuery } from "@/lib/shopping/products";

const FIRST = 3;
/** The cards that asked the shops since the app was opened. One that is drawn again waits for a tap. */
const asked = new Set<string>();
type Found = { answer: ProductAnswer } | { failed: string } | "busy";
const busy = (which: readonly number[]): Record<number, Found> => Object.fromEntries(which.map((i) => [i, "busy"]));

function Picture({ url }: { url: string | null }) {
  const [gone, setGone] = useState(false);
  return <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-[12px] bg-fog">
    {/* eslint-disable-next-line @next/next/no-img-element -- the picture of the shop, from its own address */}
    {url && !gone ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setGone(true)} className="h-full w-full object-cover" />
      : <ShoppingBag size={18} aria-hidden="true" className="text-muted" />}
  </span>;
}

function Product({ hit }: { hit: ProductHit }) {
  return <li><a href={hit.url} target="_blank" rel="noopener noreferrer" className="tap flex min-h-11 items-center gap-3 no-underline">
    <Picture url={hit.image} />
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="line-clamp-2 text-caption font-semibold text-charcoal">{hit.title}</span>
      <span className="truncate text-caption text-charcoal">{hit.kind ? `${priceOf(hit)}, ${hit.kind}` : priceOf(hit)}</span>
      <span className="truncate text-tiny text-muted">{hit.shop === hit.host ? hit.host : `${hit.host}, ${hit.shop}`}</span>
      {hit.check && <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5"><Tag tone="yellow">Not verified</Tag><span className="text-tiny text-charcoal">{labelLine(hit.check)}</span></span>}
    </span>
    <ExternalLink size={16} aria-hidden="true" className="shrink-0 text-muted" /><span className="sr-only">Opens the shop</span>
  </a></li>;
}

function Results({ query, found, retry, waiting }: { query: ProductQuery; found: Found | undefined; retry: () => void; waiting: boolean }) {
  const [all, setAll] = useState(false), limit = limitOf(query);
  const notes = [limit && `up to ${limit}`, query.sort && "cheapest first"].filter(Boolean).join(", ");
  const answer = found && found !== "busy" && "answer" in found ? found.answer : null, more = answer ? answer.products.length - FIRST : 0;
  return <section aria-label={query.query} className="flex flex-col gap-2">
    <p className="m-0 text-caption font-semibold text-charcoal first-letter:uppercase">{query.query}{notes && <span className="font-normal text-muted">{`, ${notes}`}</span>}</p>
    {found === "busy" && <p role="status" className="m-0 text-caption text-muted">Looking in shops…</p>}
    {found && found !== "busy" && "failed" in found && <><Notice tone="error" title={found.failed} /><Button size="sm" disabled={waiting} onClick={retry}>Try again</Button></>}
    {answer && <>
      {answer.rule && <p className="m-0 text-caption text-graphite">{`Not looked for. ${answer.rule}`}</p>}
      {!answer.rule && !answer.products.length && <p className="m-0 text-caption text-graphite">{answer.leftOut ? "Nothing here fits your food rules." : answer.warnings.length ? "Nothing to show." : `No shop has this now. Try other words${limit ? ", or a higher price" : ""}.`}</p>}
      {answer.products.length > 0 && <ul className="m-0 flex list-none flex-col gap-3 p-0">{answer.products.slice(0, all ? undefined : FIRST).map((hit) => <Product key={hit.id} hit={hit} />)}</ul>}
      {more > 0 && !all && <Button variant="tertiary" size="sm" onClick={() => setAll(true)}>{`Show ${more} more`}</Button>}
      {answer.leftOut > 0 && answer.products.length > 0 && <p className="m-0 text-tiny text-muted">{`${answer.leftOut} left out because of your food rules.`}</p>}
      {answer.warnings.map((text) => <p key={text} className="m-0 text-tiny text-muted">{text}</p>)}
    </>}
  </section>;
}

export default function ShopProducts({ block }: { block: ProductsBlockV1 }) {
  const [account] = useState(accountHandle), key = `${account.userId}:${block.id}`, every = block.searches.map((_, i) => i);
  // An old chat that is opened again asks nobody anything by itself.
  const [started, setStarted] = useState(() => !asked.has(key) && Math.abs(Date.now() - Date.parse(block.at)) < FRESH_MS);
  const [found, setFound] = useState<Record<number, Found>>(() => started ? busy(every) : {}), [waiting, setWaiting] = useState(started), claimed = useRef(false), live = useRef(true);
  const ask = async (which: readonly number[]) => {
    if (claimed.current) return;
    claimed.current = true; asked.add(key);
    // One after the other: the search takes only a few questions a second, from everybody together.
    for (const i of which) {
      const result = await askShops(account, block.searches[i]).then((answer) => ({ answer }), (cause: unknown) => ({ failed: cause instanceof Error ? cause.message : SHOPS_FAILED }));
      if (!live.current || !isCurrent(account)) break;
      setFound((now) => ({ ...now, [i]: result }));
    }
    claimed.current = false; setWaiting(false);
  };
  const look = (which: readonly number[]) => { setStarted(true); setWaiting(true); setFound((now) => ({ ...now, ...busy(which) })); void ask(which); };
  useEffect(() => {
    live.current = true;
    if (started) void ask(every);
    return () => { live.current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the card is new
  }, []);

  const answers = Object.values(found).flatMap((f) => (f !== "busy" && "answer" in f ? [f.answer] : [])), some = answers.some((a) => a.products.length);
  return <section aria-label="Products in shops" className="shell"><div className="surface card-sm card-ivory flex flex-col gap-4">
    {started ? block.searches.map((query, i) => <Results key={query.query} query={query} found={found[i]} waiting={waiting} retry={() => look([i])} />) : <>
      <p className="m-0 text-caption text-charcoal">{block.searches.map((s) => s.query).join(", ")}</p>
      <Button block onClick={() => look(every)}>See what shops have now</Button>
    </>}
    {some && <p className="m-0 text-tiny text-muted">You buy and pay at the shop. Shipping and tax can come on top. Your food rules are checked only against what the shop writes about a product, so read the label there. The search is from Shopify.</p>}
    {some && answers.some((a) => a.country === null) && <div className="flex flex-col items-start gap-2">
      <p className="m-0 text-tiny text-muted">Some shops may not send to you, because your country is not set.</p>
      <Link href="/settings" className={buttonClasses({ variant: "tertiary", size: "sm" })}>Set your country</Link></div>}
  </div></section>;
}

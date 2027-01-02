"use client";
import { useState } from "react";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { inputCents } from "@/lib/shopping/week/personal-prices";
import type { Item } from "@/lib/health-week/supplements";

type Offer=NonNullable<Item["offers"]>[number];
const STALE_DAYS = 30;
export default function Offers({item,today,save}:{item:Item; today:string;save:(offers:Offer[])=>Promise<boolean>}){
  const [error,say]=useState("");
  const offers=item.offers??[];
  const staleCutoff=shiftCalendarDay(today,-STALE_DAYS);
  const ranked=offers.map((o,i)=>({...o,i})).sort((a,b)=>a.totalCents/a.count-b.totalCents/b.count);
  return <details>
    <summary>Compare buying options for {item.name} ({offers.length})</summary>
    <p>Compare the same strength and form. Check the label, allergens and independent certification with your pharmacist. Saved numbers are self-reported USD estimates (include tax and shipping), not live store stock. Nothing is purchased automatically.</p>
    <p>Opening a search shares the supplement name with the store or DuckDuckGo. <a className="underline" href={"https://www.iherb.com/search?kw="+encodeURIComponent(item.name)} target="_blank" rel="noreferrer">Search iHerb</a> · <a className="underline" href={"https://www.walmart.com/search?q="+encodeURIComponent(item.name)} target="_blank" rel="noreferrer">Search Walmart</a> · <a className="underline" href={"https://duckduckgo.com/?q="+encodeURIComponent(`${item.name} local pharmacy or store`)} target="_blank" rel="noreferrer">Check local stores</a></p>
    {ranked.map(({label,date,totalCents,count,url,i},rank)=>{
      const stale = date < staleCutoff;
      return <div className="border-t border-hairline py-2" key={i}>
        <strong>{label}</strong>
        <p>{(totalCents/count).toFixed(2)}¢ per unit · ${(totalCents/100).toFixed(2)} USD for {count} · saved {date}</p>
        {stale&&<p role="status">Saved entry is older than {STALE_DAYS} days. Recheck today’s price, shipping and live stock before buying.</p>}
        {rank===0&&offers.length>1&&<p>Lowest recorded unit cost (estimate). Check today’s total and local alternatives before buying.</p>}
        {url&&URL.canParse(url)&&new URL(url).protocol==="https:"&&<a className="underline" target="_blank" rel="noopener noreferrer" href={url}>View at {new URL(url).hostname}</a>}
        <button type="button" className="rw-text" onClick={()=>void save(offers.filter((_,j)=>j!==i))}>Remove quote</button>
      </div>;
    })}
    {offers.length<8&&<form onSubmit={async e=>{
      e.preventDefault();
      const form=e.currentTarget,f=new FormData(form);
      const label=String(f.get("offer")).trim(),count=Number(f.get("count")),totalCents=inputCents(String(f.get("price"))),url=String(f.get("url")).trim();
      let secure=!url;
      if(url)try{const u=new URL(url);secure=u.protocol==="https:"&&!u.username&&!u.password&&u.hostname.includes(".");}catch{secure=false;}
      if(!secure||!label||!totalCents||!Number.isInteger(count)||count<1||count>100000){say("Check the price, quantity and HTTPS product link.");return;}
      if(await save([...offers,{label,date:today,totalCents,count,...url?{url}:{}}])){form.reset();say("");}
    }}>
      <label>Product and store<input name="offer" maxLength={120} required/></label>
      <label>Units per package<input name="count" type="number" min="1" max="100000" required/></label>
      <label>Total including tax and shipping (USD)<input name="price" maxLength={8} inputMode="decimal" required/></label>
      <label>Product link (optional)<input type="url" name="url" maxLength={600} placeholder="https://"/></label>
      <button className="rw-button">Save price</button>{error&&<p role="alert">{error}</p>}
    </form>}
  </details>;
}

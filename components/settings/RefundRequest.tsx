"use client";
import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { RefundOffer } from "@/lib/billing/contracts";
import { accountFetch, accountHandle, accountJson } from "@/lib/device/account";
import { CAPTION } from "./settings-styles";

const PATH = "/api/billing/refund";
function money(minor: number, currency: string): string {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
  return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

/** Null: refund requests are switched off, or there is no answer. Then support is the way, as before. */
async function readOffer(): Promise<RefundOffer | null> {
  const account = accountHandle();
  const res = await accountFetch(account, PATH, { cache: "no-store" }, { budget: "prefs" });
  return res.ok ? accountJson<RefundOffer>(account, res) : null;
}

/** "refused": the payment cannot be refunded here, which no repeat changes. Throws when the answer is not known. */
async function ask(): Promise<RefundOffer | "refused"> {
  const account = accountHandle();
  const res = await accountFetch(account, PATH, { method: "POST", cache: "no-store" }, { budget: "commit" });
  if (res.status === 409) return "refused";
  if (!res.ok) throw new Error("refund");
  return accountJson<RefundOffer>(account, res);
}

/** Lets somebody who cancelled ask for the first payment back. Shows nothing unless the server offers it. */
export default function RefundRequest() {
  const [offer, setOffer] = useState<RefundOffer | "refused" | null>(null);
  const [asking, setAsking] = useState(false), [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void readOffer().then((next) => { if (live) setOffer(next); }, () => {});
    return () => { live = false; };
  }, []);
  if (offer === null) return null;
  if (offer === "refused") return <Notice tone="attention" title="This payment cannot be refunded here.">Write to support and we will look at it.</Notice>;
  if (offer.state === "asked") return <Notice tone="success" title="We have your refund request.">
    Keep your membership cancelled. We check your request before the money goes back.</Notice>;
  if (offer.state === "refunded") return <Notice tone="success" title="Your first payment was refunded.">
    Your bank can take some days to show it.</Notice>;
  if (offer.state !== "available" || offer.amountMinor === null || offer.currency === null) return null;

  const submit = async () => {
    setAsking(true); setFailed(false);
    try { setOffer(await ask()); } catch { setFailed(true); } finally { setAsking(false); }
  };
  return <>
    <Button block variant="secondary" status={asking ? "pending" : "idle"} onClick={() => { void submit(); }}>Ask for your money back</Button>
    <p className={`m-0 ${CAPTION}`}>You can ask for your first payment of {money(offer.amountMinor, offer.currency)} back. You can ask once, and you cannot take
      it back. After the refund, your membership gives no access.</p>
    {failed && <Notice tone="error" title="Could not send your request. Try again." />}
  </>;
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import HeaderAvatar from "@/components/HeaderAvatar";
import ShoppingRoot from "@/components/ShoppingRoot";
import EmptyState from "@/components/ui/EmptyState";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import { onAccountReady } from "@/lib/device/account";
import { useRecipeAccess } from "@/lib/recipe-access-client";

/**
 * Shop: the saved lists, the list built from a plan, and the pantry. It was the third tab of Foods
 * (`/foods#shopping`, which now forwards here). The server still decides who has it: an account
 * without recipe access reads that plainly, with the parts of Foods it can use.
 */
export default function ShopView() {
  const { enabled, loading, unavailable, retry } = useRecipeAccess();
  const [accountEpoch, setAccountEpoch] = useState(0);
  const [visited, setVisited] = useState(false);
  if (enabled && !visited) setVisited(true);
  // Once open, ShoppingRoot survives a failed re-check, a retry or a reload in flight, so the open
  // list and its Undo are kept. Only a definite "off" or another account (the key) unmounts it.
  const mounted = enabled || (visited && (loading || unavailable));

  useEffect(() => onAccountReady((account) => setAccountEpoch(account.epoch)), []);

  return <>
    <PageTitle title="Shop" trailing={<HeaderAvatar />} />
    <nav className="settings-shortcuts" aria-label="Your foods">
      <Link href="/foods#eats">Favorites</Link>
      <Link href="/foods#avoids">Avoids</Link>
      <Link href="/foods#recipes">Recipes</Link>
    </nav>
    {loading && !mounted && <p role="status" className="surface m-0 px-4 py-3 text-caption text-graphite">
      Checking your shopping lists…
    </p>}
    {unavailable && <Notice tone="attention" title="Couldn’t open your shopping lists"
      action={{ label: "Try again", onClick: retry }}>
      Your lists and pantry are unchanged. Check your connection, then try again.
    </Notice>}
    {!enabled && !loading && !unavailable && <EmptyState title="Shopping isn’t on for your account yet"
      body="Lists, plan groceries and the pantry will appear here when it is. Until then, your favorites, food rules and recipes are in the links above." />}
    {mounted && <div hidden={unavailable} className="flex flex-col gap-5"><ShoppingRoot key={accountEpoch} /></div>}
  </>;
}

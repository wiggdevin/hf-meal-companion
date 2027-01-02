"use client";

import "@/app/jados-shop.css";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import HeaderAvatar from "@/components/HeaderAvatar";
import ShoppingRoot, { type ShopSheet } from "@/components/ShoppingRoot";
import EmptyState from "@/components/ui/EmptyState";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import { currentAccountOrNull, onAccountGone, onAccountReady } from "@/lib/device/account";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { cartReturn, type CartReturn } from "@/lib/shopping/kroger/cart-result";
import { codeInHash } from "@/lib/shopping/list-people";
import type { ReceiptsMode } from "@/lib/shopping/receipt/read";
import { dropInvite, heldInvite } from "@/lib/training/held-invite";

const SHEETS: readonly (readonly [ShopSheet, string])[] = [["lists", "Your lists"], ["kitchen", "Your kitchen"], ["receipts", "Your receipts"], ["together", "Shop together"]];
/** `/shop#week` opens the guided shop and `/shop#kitchen` the kitchen, so any screen can link to them. `/shop#join=…` is the link that somebody sends to share a list. */
const HASHES: Readonly<Record<string, ShopSheet>> = { "#week": "week", "#kitchen": "kitchen" };
const linkedSheet = (hash: string): ShopSheet | undefined => (codeInHash(hash) ? "together" : HASHES[hash]);
const dropLink = () => { if (linkedSheet(window.location.hash)) window.history.replaceState(window.history.state, "", window.location.pathname); };
const FOOD_LINKS = [["/foods#eats", "Favorites"], ["/foods#avoids", "Avoids"], ["/foods#recipes", "Recipes"]] as const;

export default function ShopView({ kroger = false, receipts = "off" }: { kroger?: boolean; receipts?: ReceiptsMode }) {
  const { enabled, loading, unavailable: noAnswer, before = false, retry } = useRecipeAccess();
  // A phone that got a yes before opens the page at once, also without a signal: the list that it kept is there.
  const unavailable = noAnswer && !before;
  const [accountEpoch, setAccountEpoch] = useState(0);
  const [visited, setVisited] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheet, setSheet] = useState<ShopSheet | null>(null), [joinCode, setJoinCode] = useState<string | null>(null);
  const [back, setBack] = useState<CartReturn | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  if (enabled && !visited) setVisited(true);
  const mounted = enabled || ((visited || before) && (loading || noAnswer));

  useEffect(() => {
    const read = () => { const { hash } = window.location, linked = linkedSheet(hash); if (linked) { setSheet(linked); setJoinCode(codeInHash(hash)); } };
    read(); window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  // Back from Kroger's sign-in. The address is cleaned at once: a reload must not say it again.
  useEffect(() => {
    const ended = cartReturn(window.location.search);
    if (!ended) return;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.hash}`);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is known only in the browser
    setBack(ended);
  }, []);
  // The address names a sheet only while it is open: a reload or a second link must work again.
  const show = (next: ShopSheet | null) => {
    const account = currentAccountOrNull();
    if (next === null) { dropLink(); if (account && joinCode) dropInvite(account, joinCode, "list"); setJoinCode(null); }
    setSheet(next);
  };
  useEffect(() => {
    const ready = onAccountReady((account) => {
      setAccountEpoch(account.epoch);
      // They opened the link to a list before they had an account. This is their first time here.
      const kept = codeInHash(window.location.hash) ? null : heldInvite(account, Date.now(), "list");
      if (kept) { setSheet("together"); setJoinCode(kept); }
    });
    // The next person starts at their own page: what this one had open goes, and so does its link, which would open it again.
    const gone = onAccountGone(() => { dropLink(); setSheet(null); setJoinCode(null); setMenuOpen(false); setVisited(false); });
    return () => { ready(); gone(); };
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // The menu's buttons go with it, so a keyboard inside it goes back to More.
      if (menuRef.current?.contains(document.activeElement)) menuRef.current.querySelector<HTMLElement>("[aria-haspopup=menu]")?.focus({ preventScroll: true });
      setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [menuOpen]);

  const foodNav = (className: string, onClick?: () => void) => (
    <nav className={className} aria-label="Your foods">
      {onClick && SHEETS.filter(([id]) => id !== "receipts" || receipts !== "off").map(([id, label]) => <button key={id} type="button" aria-haspopup="dialog" onClick={(e) => {
        // The menu goes away with this button: the sheet gives the focus back to the one that opened the menu.
        e.currentTarget.closest(".shop-header-more")?.querySelector<HTMLElement>("[aria-haspopup=menu]")?.focus({ preventScroll: true });
        onClick(); show(id);
      }}>{label}</button>)}
      {onClick && <Link href="/routine#groceries" onClick={onClick}>Quick meals & store reminders</Link>}
      {FOOD_LINKS.map(([href, label]) => <Link key={href} href={href} onClick={onClick}>{label}</Link>)}
    </nav>
  );
  const trailing = (
    <div className="flex items-center gap-1.5">
      {mounted && (
        <div ref={menuRef} className="shop-header-more">
          <button type="button" aria-label="More" aria-haspopup="menu" aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)} className="tap flex h-11 w-11 items-center justify-center rounded-full text-charcoal">
            <MoreHorizontal size={20} aria-hidden="true" />
          </button>
          {menuOpen && foodNav("shop-header-menu", () => setMenuOpen(false))}
        </div>
      )}
      <HeaderAvatar />
    </div>
  );

  return (
    <>
      <PageTitle title="Shop" trailing={trailing} />
      {!mounted && foodNav("settings-shortcuts")}
      {loading && !mounted && <p role="status" className="surface m-0 px-4 py-3 text-caption text-graphite">Checking your shopping lists…</p>}
      {unavailable && <Notice tone="attention" title="Couldn’t open your shopping lists" action={{ label: "Try again", onClick: retry }}>
        Your lists and pantry are unchanged. Check your connection, then try again.
      </Notice>}
      {!enabled && !loading && !noAnswer && <EmptyState title="Shopping isn’t on for your account yet"
        body="Lists, plan groceries and the pantry will appear here when it is. Until then, your favorites, food rules and recipes are in the links above." />}
      {mounted && <div hidden={unavailable} className="flex flex-col gap-5"><ShoppingRoot key={accountEpoch} sheet={sheet} onSheet={show} joinCode={joinCode}
        kroger={kroger} receipts={receipts} back={back} onBackSeen={() => setBack(null)} /></div>}
    </>
  );
}

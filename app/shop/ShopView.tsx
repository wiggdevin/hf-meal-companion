"use client";

import "@/app/jados-shop.css";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import HeaderAvatar from "@/components/HeaderAvatar";
import ShoppingRoot from "@/components/ShoppingRoot";
import EmptyState from "@/components/ui/EmptyState";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import { onAccountReady } from "@/lib/device/account";
import { useRecipeAccess } from "@/lib/recipe-access-client";

const FOOD_LINKS = [["/foods#eats", "Favorites"], ["/foods#avoids", "Avoids"], ["/foods#recipes", "Recipes"]] as const;

export default function ShopView() {
  const { enabled, loading, unavailable, retry } = useRecipeAccess();
  const [accountEpoch, setAccountEpoch] = useState(0);
  const [visited, setVisited] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  if (enabled && !visited) setVisited(true);
  const mounted = enabled || (visited && (loading || unavailable));

  useEffect(() => onAccountReady((account) => setAccountEpoch(account.epoch)), []);
  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("mousedown", onDoc); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [menuOpen]);

  const foodNav = (className: string, onClick?: () => void) => (
    <nav className={className} aria-label="Your foods">
      {FOOD_LINKS.map(([href, label]) => <Link key={href} href={href} onClick={onClick}>{label}</Link>)}
    </nav>
  );
  const trailing = (
    <div className="flex items-center gap-1.5">
      {mounted && (
        <div ref={menuRef} className="shop-header-more">
          <button type="button" aria-label="More shopping links" aria-haspopup="menu" aria-expanded={menuOpen}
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
      {!enabled && !loading && !unavailable && <EmptyState title="Shopping isn’t on for your account yet"
        body="Lists, plan groceries and the pantry will appear here when it is. Until then, your favorites, food rules and recipes are in the links above." />}
      {mounted && <div hidden={unavailable} className="flex flex-col gap-5"><ShoppingRoot key={accountEpoch} /></div>}
    </>
  );
}

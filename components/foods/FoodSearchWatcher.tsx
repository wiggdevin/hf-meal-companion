"use client";

import { Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { foodSearchIn, withoutFoodSearch } from "@/lib/foods/search-link";

type Props = {
  /** Called once per request with the cleaned words. */
  onSearch: (words: string) => void;
  /** Answer the request: take it out of the address, so a reload does not open it again and the same
   *  link works twice. Without it the request is only read. */
  take?: boolean;
};

/** Mount a `take` watcher only once the page has its data (a later commit than the first), when
 *  Next's own history wrapper is in place to keep its state on the entry. */
function Watcher({ onSearch, take = false }: Props): null {
  // Re-runs for a link tapped while Foods is already open, where only the query changes.
  const search = useSearchParams()?.toString() ?? "";
  const latest = useRef(onSearch);
  useLayoutEffect(() => { latest.current = onSearch; });
  useEffect(() => {
    const words = foodSearchIn(window.location.search);
    if (!words) return;
    if (take) {
      const { pathname, search: query, hash } = window.location;
      window.history.replaceState(null, "", `${pathname}${withoutFoodSearch(query)}${hash}`);
    }
    latest.current(words);
  }, [search, take]);
  return null;
}

/** Foods' half of the `/foods?search=…` link. `useSearchParams` needs the boundary on a static page. */
export default function FoodSearchWatcher(props: Props) {
  return <Suspense fallback={null}><Watcher {...props} /></Suspense>;
}

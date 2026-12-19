"use client";

import { Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { foodSearchIn, withoutFoodSearch } from "@/lib/foods/search-link";

type Props = { onSearch: (words: string) => void; take?: boolean };

function Watcher({ onSearch, take = false }: Props): null {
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

export default function FoodSearchWatcher(props: Props) {
  return <Suspense fallback={null}><Watcher {...props} /></Suspense>;
}

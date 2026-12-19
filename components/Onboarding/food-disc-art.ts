"use client";

import { useEffect, useState } from "react";

let manifestPromise: Promise<void> | null = null;
let artByKey: Readonly<Record<string, string>> = {};
const listeners = new Set<() => void>();

function loadManifest(): Promise<void> {
  if (!manifestPromise) {
    manifestPromise = fetch("/food-art/manifest.json")
      .then((res) => (res.ok ? (res.json() as Promise<{ items?: { key: string; file: string }[] }>) : null))
      .then((data) => {
        if (!data?.items) return;
        const map: Record<string, string> = {};
        for (const item of data.items) if (item?.key && item?.file) map[item.key] = `/food-art/${item.file}`;
        artByKey = map;
        for (const listener of listeners) listener();
      })
      .catch(() => {});
  }
  return manifestPromise;
}

export const foodDiscArtUrl = (starterId: string): string | null => artByKey[starterId] ?? null;

export function useFoodDiscArtReady(): void {
  const [, forceRender] = useState(0);
  useEffect(() => {
    let mounted = true;
    const onReady = () => { if (mounted) forceRender((n) => n + 1); };
    listeners.add(onReady);
    void loadManifest().then(onReady);
    return () => { mounted = false; listeners.delete(onReady); };
  }, []);
}

import { freshnessLine, type Freshness } from "@/lib/dev/freshness";

export default function DevFreshnessBanner() {
  if (process.env.NODE_ENV !== "development") return null;
  let value: Freshness | null = null;
  try { value = JSON.parse(process.env.NEXT_PUBLIC_DEV_FRESHNESS ?? "null") as Freshness | null; }
  catch { value = null; }
  const line = freshnessLine(value);
  return line ? <div role="alert" className="relative z-[100] w-full bg-alert px-4 py-2 text-center text-caption text-on-primary">{line}</div> : null;
}

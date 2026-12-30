import Link from "next/link";
import type { LogSearchBlockV1 } from "@/lib/coach/ui-blocks";

export default function LogSearchBlock({ block }: { block: LogSearchBlockV1 }) {
  return <Link className="tap pill self-end" style={{ minHeight: 44 }} href={`/?log=open&q=${encodeURIComponent(block.query)}`}>
    <span className="pill-in flex h-full min-h-[42px] items-center px-3 text-caption text-charcoal">Search for “{block.query}” to log it</span>
  </Link>;
}

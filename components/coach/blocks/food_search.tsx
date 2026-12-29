"use client";
import { useState } from "react";
import Link from "next/link";
import type { CoachBlockContext, FoodBlockRef } from "@/components/coach/blocks/context";
import type { CoachAction } from "@/lib/coach/actions";
import { favorRefusedLine } from "@/lib/coach/actions/confirm";
import { FavorNeedsConfirm, onAvoidHere } from "@/lib/coach/avoid-now";
import type { FoodSearchBlockV1 } from "@/lib/coach/ui-blocks";
import KcalText from "@/components/ui/KcalText";
import Tag from "@/components/ui/Tag";
import Notice from "@/components/ui/Notice";
type Row = FoodSearchBlockV1["results"][number];
type FavorHold = { action?: CoachAction; tone: "error" | "neutral"; title: string };
const askToFavor = (r: Row, verdict: "blocked" | "unverified"): FavorHold => ({
  tone: "neutral", title: `${r.name} needs your OK. Use Confirm below.`,
  action: {
    kind: "add_to_eats", actionId: crypto.randomUUID(), name: r.name, foodRefId: r.foodRefId,
    catalogFoodRevisionId: Number(r.revisionId) || null, kcalPer100g: r.kcalPer100g ?? null,
    proteinPer100g: null, carbsPer100g: null, fatPer100g: null, verdict, flagged: [],
  },
});
function favorHold(r: Row): FavorHold | null {
  if (r.favor === "refused") return { tone: "error", title: favorRefusedLine(r.name) };
  if (!r.favor || (r.blocked && r.favor !== "avoid")) {
    return { tone: "error", title: `Search for ${r.name} again to check it against your food rules.` };
  }
  return r.favor === "allowed" ? null : askToFavor(r, r.favor === "avoid" || onAvoidHere(r.name) ? "blocked" : "unverified");
}
const refOf = (r: Row): FoodBlockRef => ({
  foodRefId: r.foodRefId, revisionId: r.revisionId, name: r.name, blocked: r.blocked === true || r.status === "avoid",
});
export default function FoodSearchBlock({ block, ctx }: { block: FoodSearchBlockV1; ctx: CoachBlockContext }) {
  const [changed, setChanged] = useState<Partial<Record<string, "eats" | "avoid">>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "error" | "neutral"; title: string } | null>(null);
  const desired = block.intent === "eats" ? "eats" : block.intent === "avoid" ? "avoid" : null;
  const hold = ({ action, ...said }: FavorHold) => { if (action) ctx.applyAction(action); setNotice(said); };
  async function act(row: Row) {
    if (busy) return;
    setNotice(null);
    const held = block.intent === "eats" ? favorHold(row) : null;
    if (held) return hold(held);
    setBusy(row.foodRefId);
    try {
      const saved = block.intent === "log" ? await ctx.logFood(refOf(row))
        : block.intent === "eats" ? await ctx.markEats(refOf(row)) : await ctx.markAvoid(refOf(row));
      if (typeof saved === "string") setNotice({ tone: "neutral", title: saved });
      if (desired) setChanged((cur) => ({ ...cur, [row.foodRefId]: desired }));
    } catch (cause) {
      if (cause instanceof FavorNeedsConfirm) return hold(askToFavor(row, "blocked"));
      setNotice({ tone: "error", title: cause instanceof Error ? cause.message : "That did not save. Try again." });
    } finally { setBusy(null); }
  }
  return <div className="shell rounded-2xl!">
    <div className="surface flex flex-col rounded-2xl!" style={{ padding: "4px 12px" }}>
      {block.results.map((row, i) => {
        const status = changed[row.foodRefId] ?? row.status, blocked = row.blocked === true || status === "avoid";
        const label = block.intent === "log" ? (blocked ? "Log anyway" : "Log") : block.intent === "eats" ? "Favor" : "Avoid";
        return <div key={`${row.foodRefId}:${row.revisionId}`}
          className={`flex min-h-16 items-center gap-3 py-2 ${i < block.results.length - 1 ? "border-b border-hairline" : ""}`}>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate text-caption font-normal">{row.name}</span>
            <span className="flex flex-wrap items-center gap-2 text-tiny font-normal text-muted">
              <span>{row.kcalPer100g == null ? "Calories unavailable"
                : <KcalText text={`${Math.round(row.kcalPer100g)} kcal / 100 g`} />}</span>
              {status !== "neutral" && <Tag tone={status === "eats" ? "sage" : "red"} size="sm">
                {status === "eats" ? "Favored" : "Avoid"}</Tag>}
              {blocked && <span className="font-normal text-alert">Blocked</span>}
              {!blocked && row.unverified && <span className="font-normal">Not verified</span>}
            </span>
          </span>
          {desired !== null && status === desired ? <span className="text-tiny font-normal text-graphite">{label}</span>
            : <button type="button" disabled={busy !== null} onClick={() => void act(row)}
              className="tap pill shrink-0 disabled:opacity-40" style={{ minHeight: 44 }}>
              <span className="pill-in flex h-full min-h-[42px] items-center px-3 text-caption text-charcoal">
                {busy === row.foodRefId ? "Saving…" : label}
              </span>
            </button>}
        </div>;
      })}
      {notice && <Notice tone={notice.tone} title={notice.title} className="my-2" />}
      {block.truncated && <Link className="tap flex items-center self-end px-1 text-sm underline"
        style={{ minHeight: 44 }} href={`/foods?search=${encodeURIComponent(block.query)}`}>Search all foods</Link>}
    </div>
  </div>;
}

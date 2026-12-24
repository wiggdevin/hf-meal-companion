import type { SupabaseClient } from "@supabase/supabase-js";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import type { CaptureDraft, UiBlock } from "@/lib/coach/ui-blocks";
import { foodKey, inputHash, type FacetFoodInput } from "@/lib/foods/facet-keys";
import type { CheckSanity, DeterministicSanity, SanityAnnotation, SanityDraft, SanityResult, TypicalServing } from "@/lib/log/sanity-types";
import { errMsg, isRecord } from "@/lib/server/coach-helpers";

type ToolCalls = Record<string, unknown> & { actions?: CoachAction[]; blocks?: UiBlock[] };
type SanityItem = {
  itemId: string; name: string; brand?: string | null; description?: string | null;
  preparation?: string | null; ingredientsText?: string | null; grams: number | null;
  kcalPer100g?: number | null; catalogFoodRevisionId?: number | null;
};
export type CoachSanityRun = { toolCalls: ToolCalls; actions: CoachAction[]; settled: Promise<ToolCalls> };
type SanityDeps = { check: CheckSanity; schedule?: (task: () => Promise<void>) => void };
type DeterministicDeps = {
  deterministic: DeterministicSanity;
  typical?: (portions: readonly { id: string | number; description: string; gramWeight: number; isDefault: boolean }[]) => { grams: number; label: string } | null;
};
type CaptureItem = Exclude<CaptureDraft, { status: "resolved" }>["items"][number];

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const nonEmpty = (v: string | null | undefined) => v?.trim() ? v.trim() : null;
const toToolCalls = (v: unknown): ToolCalls => isRecord(v) ? v as ToolCalls : {};
const annotation = (r: SanityResult): SanityAnnotation => ({ status: r.sanityStatus, warnings: r.warnings });
const energy = (p: Record<string, number | null> | undefined) => { const v = p?.energy_kcal ?? p?.energy_kcal_calc; return finite(v) ? v : null; };

/** Only item-owned food fields cross the sanity boundary; caller state is never forwarded. */
export function sanityDraftFromItem(item: SanityItem): SanityDraft {
  const food: FacetFoodInput = {
    name: item.name, ...(nonEmpty(item.brand) ? { brand: nonEmpty(item.brand)! } : {}),
    ...(nonEmpty(item.description) ? { description: nonEmpty(item.description)! } : {}),
    ...(nonEmpty(item.preparation) ? { preparation: nonEmpty(item.preparation)! } : {}),
    ...(nonEmpty(item.ingredientsText) ? { ingredientsText: nonEmpty(item.ingredientsText)! } : {}),
  };
  const gramsPerServing = finite(item.grams) ? item.grams : null, kcalPer100g = finite(item.kcalPer100g) ? item.kcalPer100g : null;
  const rev = item.catalogFoodRevisionId;
  return {
    itemId: item.itemId, food,
    amounts: { gramsPerServing, kcalPerServing: gramsPerServing !== null && kcalPer100g !== null ? gramsPerServing * kcalPer100g / 100 : null },
    ...(Number.isSafeInteger(rev) && Number(rev) > 0 ? { facetKey: { foodKey: foodKey({ kind: "catalog_revision", id: Number(rev) }), inputHash: inputHash(food) } } : {}),
  };
}

const barcodeItem = (d: Extract<CaptureDraft, { status: "resolved" }>, typical?: TypicalServing): SanityItem => ({
  itemId: d.match.foodRefId, name: d.match.description, brand: d.match.brand, ingredientsText: d.match.ingredientsText,
  grams: typical?.grams ?? null, kcalPer100g: energy(d.match.per100g), catalogFoodRevisionId: d.match.revisionId,
});
const captureItem = (d: Exclude<CaptureDraft, { status: "resolved" }>, it: CaptureItem): SanityItem => ({
  itemId: String(it.seq), name: it.label, grams: it.grams, catalogFoodRevisionId: it.catalogFoodRevisionId,
  ...(d.labelFood ? { brand: d.labelFood.brand, ingredientsText: d.labelFood.ingredientsText, kcalPer100g: energy(d.labelFood.per100g) } : {}),
});
const actionItem = (actionId: string, it: GroundedActionItem, i: number): SanityItem => ({
  itemId: `${actionId}:${i}`, name: it.name, grams: it.grams, kcalPer100g: it.kcalPer100g, catalogFoodRevisionId: it.catalogFoodRevisionId,
});

function barcodeServing(d: Extract<CaptureDraft, { status: "resolved" }>, typical?: DeterministicDeps["typical"]): TypicalServing | undefined {
  const s = typical?.(d.match.portions);
  if (s && finite(s.grams) && s.grams > 0 && nonEmpty(s.label)) return { grams: s.grams, label: s.label.trim() };
  const first = d.match.portions.find((p) => finite(p.gramWeight) && p.gramWeight > 0 && nonEmpty(p.description));
  return first ? { grams: first.gramWeight, label: first.description.trim() } : undefined;
}

function captureServing(d: Exclude<CaptureDraft, { status: "resolved" }>, it: CaptureItem): TypicalServing | undefined {
  if ((d.method !== "photo" && d.method !== "label") || !finite(it.qty) || it.qty <= 0 || !finite(it.grams) || it.grams <= 0) return undefined;
  const label = nonEmpty(it.unit);
  return label && (it.portionId !== null || (d.labelFood !== undefined && !/^(?:g|gram|grams|ml)$/i.test(label)))
    ? { grams: it.grams / it.qty, label } : undefined;
}

export function attachDeterministicSanity<T extends CaptureDraft>(draft: T, deps: DeterministicDeps): T {
  if ("status" in draft) {
    const suggestion = barcodeServing(draft, deps.typical);
    return { ...draft, match: { ...draft.match, sanity: annotation(deps.deterministic(sanityDraftFromItem(barcodeItem(draft, suggestion)))),
      ...(suggestion ? { typicalServing: suggestion } : {}) } } as T;
  }
  return { ...draft, items: draft.items.map((it) => {
    const suggestion = captureServing(draft, it);
    return { ...it, sanity: annotation(deps.deterministic(sanityDraftFromItem(captureItem(draft, it)))),
      ...(suggestion ? { typicalServing: suggestion } : {}) };
  }) } as T;
}

export function attachDeterministicCoachSanity(value: unknown, deps: DeterministicDeps): ToolCalls {
  const tc = toToolCalls(value);
  return { ...tc,
    ...(tc.actions ? { actions: tc.actions.map((a) => a.kind !== "log_meal" ? a : {
      ...a, items: a.items.map((it, i) => ({ ...it, sanity: annotation(deps.deterministic(sanityDraftFromItem(actionItem(a.actionId, it, i)))) })) }) } : {}),
    ...(tc.blocks ? { blocks: tc.blocks.map((b) => b.kind === "log_draft" ? { ...b, draft: attachDeterministicSanity(b.draft, deps) } : b) } : {}),
  };
}

export const hasCoachSanityTargets = (value: unknown): boolean => {
  const tc = toToolCalls(value);
  return tc.actions?.some((a) => a.kind === "log_meal") === true || tc.blocks?.some((b) => b.kind === "log_draft") === true;
};

/** Runs after the assistant row exists with deterministic annotations; fails open, off the log path. */
export function startPersistedCoachSanity(
  admin: SupabaseClient, userId: string, messageId: string, value: unknown, signal: AbortSignal, deps: SanityDeps,
): CoachSanityRun {
  const tc = toToolCalls(value);
  if (!hasCoachSanityTargets(tc)) return { toolCalls: tc, actions: tc.actions ?? [], settled: Promise.resolve(tc) };
  const task = async (): Promise<ToolCalls> => {
    let spent = false;
    const checkOnce = async (draft: SanityDraft, current?: SanityAnnotation): Promise<SanityAnnotation> => {
      if (current?.status !== "pending") return current ?? { status: "unknown", warnings: [] };
      if (spent) return { status: "unknown", warnings: [] };
      spent = true;
      return annotation(await deps.check(draft, { signal, userId }));
    };
    const checked: ToolCalls = { ...tc,
      ...(tc.actions ? { actions: await Promise.all(tc.actions.map(async (a) => a.kind !== "log_meal" ? a
        : { ...a, items: await Promise.all(a.items.map(async (it, i) => ({ ...it, sanity: await checkOnce(sanityDraftFromItem(actionItem(a.actionId, it, i)), it.sanity) }))) })) } : {}),
      ...(tc.blocks ? { blocks: await Promise.all(tc.blocks.map(async (b): Promise<UiBlock> => b.kind !== "log_draft" ? b
        : { ...b, draft: "status" in b.draft
          ? { ...b.draft, match: { ...b.draft.match, sanity: await checkOnce(sanityDraftFromItem(barcodeItem(b.draft, b.draft.match.typicalServing)), b.draft.match.sanity) } }
          : { ...b.draft, items: await Promise.all(b.draft.items.map(async (it) => ({ ...it, sanity: await checkOnce(sanityDraftFromItem(captureItem(b.draft as Exclude<CaptureDraft, { status: "resolved" }>, it)), it.sanity) }))) } })) } : {}),
    };
    try {
      const { error } = await admin.from("coach_messages").update({ tool_calls: checked }).eq("id", messageId).eq("user_id", userId);
      if (error) console.error("coach sanity write-back failed", { error: error.message.slice(0, 200) });
    } catch (e) { console.error("coach sanity write-back failed", { error: errMsg(e) }); }
    return checked;
  };
  const settled = new Promise<ToolCalls>((resolve, reject) => {
    // The host keeps the function alive only while the scheduled promise is open, so it must last as long as the check.
    const run = () => task().then(resolve, reject);
    try { (deps.schedule ?? ((cb) => queueMicrotask(() => void cb())))(run); } catch { queueMicrotask(() => void run()); }
  }).catch((e: unknown) => { console.error("coach sanity failed open", { error: errMsg(e) }); return tc; });
  return { toolCalls: tc, actions: tc.actions ?? [], settled };
}

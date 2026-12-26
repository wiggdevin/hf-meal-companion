import { coachAttachmentSchema, type CoachAttachment } from "@/lib/coach/attachments";
import { groundedCoachActionSchema, type CoachAction } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import { messageMemory, type MessageMemory } from "@/lib/coach/memory-note";
import { composedMealSchema, uiBlockSchema, type UiBlock } from "@/lib/coach/ui-blocks";
import { tasteChipsProposalSchema, type TasteChipsProposal } from "@/lib/coach/taste-chips-card";
import { BY_APP, byJev, byModel, parseProvenance, type Provenance } from "@/lib/provenance";

export type HistoryCitation = { id: string; threadId: string; seq: number; createdAt: string; title: string; matchTerms?: string[] };
export type CoachMessageView = {
  id: string; role: "user" | "assistant"; content: string; seq: number; createdAt: string;
  attachments?: CoachAttachment[]; blocks?: UiBlock[]; actions?: CoachAction[]; composed?: ComposedMeal[];
  historySources?: HistoryCitation[]; tasteChips?: TasteChipsProposal; memory?: MessageMemory; provenance?: Provenance;
};
export type CoachMessageViewRow = {
  id: string; role: "user" | "assistant"; content: string; seq: number; created_at?: string | null;
  tool_calls?: unknown; model_id?: string | null; ai_call_id?: string | null; deflected?: boolean | null;
};
const objectOf = (v: unknown) => (v !== null && !Array.isArray(v) && typeof v === "object" ? (v as Record<string, unknown>) : null);
const validArray = <T>(v: unknown, parse: (item: unknown) => T | null): T[] => Array.isArray(v) ? v.flatMap((item) => { const p = parse(item); return p === null ? [] : [p]; }) : [];
const parseWith = <T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } }, map?: (v: T) => T) =>
  (item: unknown) => { const p = schema.safeParse(item); return p.success ? (map ? map(p.data) : p.data) : null; };
const JEV_RANK_NOTE = /^fits \d+ %, (?:natural|acceptable|not a) /, FIT_RANK_NOTE = /^fits \d+ %$/;

export function cardProvenance(meal: ComposedMeal): Provenance | undefined {
  const stamped = parseProvenance(meal.provenance);
  if (stamped) return stamped;
  if (typeof meal.rankNote !== "string") return undefined;
  return JEV_RANK_NOTE.test(meal.rankNote) ? byJev("suggest-options") : FIT_RANK_NOTE.test(meal.rankNote) ? BY_APP : undefined;
}
/** Never attribute an unstamped ranked card to the turn's model. */
export const mealProvenance = (meal: ComposedMeal, turn: Provenance | undefined) => cardProvenance(meal) ?? (meal.rankNote ? undefined : turn);
const withCardProvenance = (meal: ComposedMeal): ComposedMeal => {
  const { provenance: _stored, ...rest } = meal, provenance = cardProvenance(meal);
  return provenance ? { ...rest, provenance } : rest;
};
export function messageProvenance(row: CoachMessageViewRow): Provenance | undefined {
  if (row.role !== "assistant") return undefined;
  const calls = objectOf(row.tool_calls), stored = parseProvenance(calls?.provenance);
  if (stored) return stored;
  if ((typeof row.model_id === "string" && row.model_id !== "") || (typeof row.ai_call_id === "string" && row.ai_call_id !== "")) return byModel();
  if (row.deflected === true || row.model_id === "") return BY_APP;
  if (calls?.fastPath === true && typeof calls.intent === "string" && calls.intent !== "suggest_options") return byJev("coach-intent");
  const draft = Array.isArray(calls?.blocks) ? calls.blocks.map(objectOf).find((b) => b?.kind === "log_draft") : undefined;
  return draft?.source === "capture" ? byModel() : draft?.source === "barcode" ? BY_APP : undefined;
}
function blockProvenance(block: UiBlock, message: Provenance | undefined): UiBlock {
  switch (block.kind) {
    case "quick_replies": return { ...block, provenance: message?.ai && message.source === "model" ? message : byModel() };
    case "next_action_chip": return { ...block, provenance: BY_APP };
    case "log_draft": return { ...block, provenance: parseProvenance((block.draft as { provenance?: unknown }).provenance) ?? (block.source === "barcode" ? BY_APP : byModel()) };
    case "food_ideas": return { ...block, ideas: block.ideas.map((idea) => withCardProvenance(idea as ComposedMeal)) };
    default: return block;
  }
}
export function toMessageView(row: CoachMessageViewRow): CoachMessageView {
  const calls = objectOf(row.tool_calls), provenance = messageProvenance(row);
  const attachments = validArray(calls?.attachments, parseWith(coachAttachmentSchema));
  const blocks = validArray(calls?.blocks, parseWith(uiBlockSchema, (b) => blockProvenance(b, provenance)));
  const actions = validArray(calls?.actions, parseWith(groundedCoachActionSchema));
  const composedRaw = calls?.composed;
  const composed = validArray(Array.isArray(composedRaw) ? composedRaw : composedRaw ? [composedRaw] : [], parseWith(composedMealSchema, (m) => withCardProvenance(m as ComposedMeal)));
  const tasteChipsRead = row.role === "assistant" ? tasteChipsProposalSchema.safeParse(calls?.tasteChips) : null;
  const memory = row.role === "assistant" ? messageMemory(calls) : null;
  const historySources = validArray(calls?.historySources, (item): HistoryCitation | null => {
    const s = objectOf(item);
    if (!s || typeof s.id !== "string" || typeof s.threadId !== "string" || typeof s.seq !== "number"
      || !Number.isSafeInteger(s.seq) || typeof s.createdAt !== "string" || typeof s.title !== "string") return null;
    const matchTerms = Array.isArray(s.matchTerms) ? s.matchTerms.filter((t): t is string => typeof t === "string" && /^[\p{L}\p{N}]{3,40}$/u.test(t)).slice(0, 8) : [];
    return { id: s.id, threadId: s.threadId, seq: s.seq, createdAt: s.createdAt, title: s.title, ...(matchTerms.length ? { matchTerms } : {}) };
  }).slice(0, 4);
  return {
    id: row.id, role: row.role, content: row.content, seq: row.seq, createdAt: row.created_at ?? new Date(0).toISOString(),
    ...(attachments.length > 0 ? { attachments } : {}), ...(blocks.length > 0 ? { blocks } : {}), ...(actions.length > 0 ? { actions } : {}),
    ...(composed.length > 0 ? { composed } : {}), ...(historySources.length > 0 ? { historySources } : {}),
    ...(tasteChipsRead?.success ? { tasteChips: tasteChipsRead.data } : {}), ...(memory ? { memory } : {}), ...(provenance ? { provenance } : {}),
  };
}

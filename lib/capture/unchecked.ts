/** A stored verdict that nobody checked again says "not verified": "allowed" is withdrawn and a block stays. Server and phone. */
type Obj = Record<string, unknown>;
export const obj = (v: unknown): Obj => (v !== null && typeof v === "object" ? v as Obj : {});
export const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
export const isPendingDraft = (block: unknown): boolean => obj(block).kind === "log_draft" && obj(block).status === "pending";

/** The draft with each food in it changed: the scanned one, or every item and its other matches. */
export function withFoods<T>(draft: T, change: (food: Obj) => Obj): T {
  const d = obj(draft);
  return { ...draft,
    ...(d.match ? { match: change(obj(d.match)) } : {}),
    ...(d.items ? { items: list(d.items).map((item) => ({ ...change(item), alternatives: list(item.alternatives).map(change) })) } : {}) };
}
export const doubt = (food: Obj): Obj =>
  obj(food.policy).verdict === "allowed" ? { ...food, policy: { ...obj(food.policy), verdict: "unverified" } } : food;
export const doubtDraft = <T,>(draft: T): T => withFoods(draft, doubt);
export const doubtBlock = <T,>(block: T): T =>
  isPendingDraft(block) ? { ...block, draft: doubtDraft(obj(block).draft) } : block;

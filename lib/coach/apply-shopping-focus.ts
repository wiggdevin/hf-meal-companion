"use client";

import type { CoachAction } from "@/lib/coach/actions";
import type { ApplyContext, ApplyResult, UndoToken } from "@/lib/coach/apply-shared";
import { accountHandle, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { recipeAccessForCurrentAccount } from "@/lib/recipe-access-client";
import { undoShoppingFocusWrite, writeShoppingFocus } from "@/lib/shopping/focus-client";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";

export const SHOPPING_FOCUS_UNAVAILABLE_REASON = SHOPPING_COMING_SOON;
type FocusAction = Extract<CoachAction, { kind: "set_shopping_focus" }>;
type FocusToken = Extract<UndoToken, { kind: "set_shopping_focus" }>;

export async function applySetShoppingFocus(action: FocusAction, ctx: Pick<ApplyContext, "account"> = {}): Promise<ApplyResult> {
  const h = ctx.account ?? accountHandle();
  if (!await recipeAccessForCurrentAccount(h)) return { status: "failed", reason: SHOPPING_FOCUS_UNAVAILABLE_REASON };
  try {
    const { actionId } = await writeShoppingFocus(h, action.on, action.days);
    return { status: "applied", token: { kind: "set_shopping_focus", actionId } };
  } catch (error) {
    rethrowAccountChanged(error);
    return { status: "failed", reason: "That didn't save. Try again." };
  }
}

export async function undoSetShoppingFocus(token: FocusToken, h: AccountHandle = accountHandle()): Promise<void> {
  await undoShoppingFocusWrite(h, token.actionId);
}

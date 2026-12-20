import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { readCareBalance } from "@/lib/server/care-points";
import { callCareRpc } from "@/lib/server/query-helpers";
import type { CareEquipResult, CarePurchaseResult, CareShopItem, CareShopResponse, CareSlot } from "@/lib/care/contract";

type ItemRow = { id: string; slot: string; tier: string; price: number; asset_key: string; mascots: string[] };

export async function readCareShop(client: SupabaseClient, userId: string): Promise<CareShopResponse> {
  const [items, owned, equipped, points] = await Promise.all([
    client.from("care_items").select("id, slot, tier, price, asset_key, mascots").eq("active", true),
    client.from("care_inventory").select("item_id").eq("user_id", userId),
    client.from("care_equipped").select("equipped, rev").eq("user_id", userId).maybeSingle(),
    readCareBalance(client, userId),
  ]);
  const err = items.error ?? owned.error ?? equipped.error;
  if (err) throw new HttpError(502, "care_shop_read_failed", "The shop could not be read.", { cause: err });
  const list: CareShopItem[] = (items.data as ItemRow[] ?? []).map((r) => ({
    id: r.id, slot: r.slot as CareSlot, tier: r.tier as CareShopItem["tier"], price: r.price,
    assetKey: r.asset_key, mascots: r.mascots,
  }));
  const equippedRow = equipped.data as { equipped: Record<string, string>; rev: number } | null;
  return {
    items: list, owned: (owned.data as { item_id: string }[] ?? []).map((r) => r.item_id),
    equipped: equippedRow?.equipped ?? {}, rev: equippedRow?.rev ?? 0, balance: points.balance,
  };
}

export async function purchaseCareItem(
  client: SupabaseClient, userId: string, itemId: string, actionId: string, localDate: string, zone: string,
): Promise<CarePurchaseResult> {
  const buyFail = (cause: unknown) => new HttpError(502, "care_purchase_failed", "That purchase did not go through. Try again.", { cause });
  const data = await callCareRpc(client, "care_purchase",
    { p_user_id: userId, p_item_id: itemId, p_action_id: actionId, p_local_date: localDate, p_zone: zone },
    "care_purchase_failed", "That purchase did not go through. Try again.", "That purchase could not be made.");
  const answer = data as { status?: string; short?: number;
    receipt?: { actionId?: string; itemId?: string; price?: number; balance?: number } } | null;
  if (answer?.status === "applied" || answer?.status === "existing") {
    const r = answer.receipt;
    if (!r || typeof r.actionId !== "string" || typeof r.itemId !== "string" || typeof r.price !== "number" || typeof r.balance !== "number") throw buyFail(answer);
    return { status: answer.status, receipt: { actionId: r.actionId, itemId: r.itemId, price: r.price, balance: r.balance } };
  }
  if (answer?.status === "unknown_item" || answer?.status === "owned" || answer?.status === "action_conflict") return { status: answer.status };
  if (answer?.status === "insufficient") return { status: "insufficient", short: typeof answer.short === "number" ? answer.short : 0 };
  throw buyFail(answer);
}

export async function equipCareItem(
  client: SupabaseClient, userId: string, slot: CareSlot, itemId: string | null, rev: number | null,
): Promise<CareEquipResult> {
  const data = await callCareRpc(client, "care_equip",
    { p_user_id: userId, p_slot: slot, p_item_id: itemId, p_rev: rev },
    "care_equip_failed", "That did not save. Try again.", "That could not be worn.");
  const answer = data as { status?: string; equipped?: Record<string, string>; rev?: number } | null;
  if (!answer || typeof answer.rev !== "number" || !["ok", "conflict", "not_owned", "wrong_slot"].includes(answer.status ?? "")) {
    throw new HttpError(502, "care_equip_failed", "That did not save. Try again.", { cause: answer });
  }
  return { status: answer.status as CareEquipResult["status"], equipped: answer.equipped ?? {}, rev: answer.rev };
}

"use client";
import { AccountChanged, accountJson, type AccountHandle } from "@/lib/device/account";

export const jsonInit = (method: string, value: unknown): RequestInit => ({
  method, cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(value),
});

export async function readErrorCode(h: AccountHandle, res: Response): Promise<string> {
  try {
    const body = await accountJson<{ error?: unknown } | null>(h, res);
    return typeof body?.error === "string" ? body.error : "";
  } catch (cause) {
    if (cause instanceof AccountChanged) throw cause;
    return "";
  }
}

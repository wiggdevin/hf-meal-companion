"use client";
/** Client transport for Plan photo/link inspire requests plus shared JSON POST helper. */
import { signAndUpload } from "@/lib/capture-client";
import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { resizeImage } from "@/lib/media/resize";
import type { InspireRequest, InspireResult, PhotoRead } from "@/lib/plan/inspire-types";

export class InspireError extends Error {}
export type UploadedPhoto = { image: Blob; mediaPath: string };

export const clampTargetKcal = (kcal?: number) => (kcal && kcal >= 100 && kcal <= 3000 ? Math.round(kcal) : undefined);

export async function postPlanJson(
  h: AccountHandle, url: string, body: unknown, budget: "propose" | "coach" | "ideas",
): Promise<{ res: Response; json: unknown }> {
  let res: Response;
  try {
    res = await accountFetch(h, url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    }, { budget });
  } catch (e) {
    if (e instanceof AccountChanged) throw e;
    throw new InspireError("That took too long. Try again.");
  }
  const json = await accountJson<unknown>(h, res).catch((e: unknown) => {
    if (e instanceof AccountChanged) throw e;
    return null;
  });
  return { res, json };
}

async function post(h: AccountHandle, body: InspireRequest): Promise<InspireResult> {
  const { res, json } = await postPlanJson(h, "/api/plan/inspire", body, "propose");
  if (!res.ok || !json) throw new InspireError((json as { message?: string } | null)?.message ?? "Couldn’t read that. Try again.");
  return json as InspireResult;
}

export async function uploadPlanPhoto(h: AccountHandle, file: Blob): Promise<UploadedPhoto> {
  let image: Blob;
  try { image = await resizeImage(file); }
  catch { throw new InspireError("That photo couldn’t be opened. Try a JPEG or PNG."); }
  const uploaded = await signAndUpload("image", image, fetch, { account: h });
  if (uploaded.kind === "failed") throw new InspireError(uploaded.outcome.message);
  return { image, mediaPath: uploaded.path };
}

export function readPlanPhoto(h: AccountHandle, mediaPath: string, localDate: string, opts: { as?: PhotoRead; targetKcal?: number } = {}) {
  const targetKcal = clampTargetKcal(opts.targetKcal);
  return post(h, { kind: "photo", mediaPath, localDate, ...(opts.as ? { as: opts.as } : {}), ...(targetKcal ? { targetKcal } : {}) });
}

export const inspireFromUrl = (h: AccountHandle, url: string, localDate: string) =>
  post(h, { kind: "url", url: url.trim(), localDate });

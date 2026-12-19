/** Single-frame barcode check on a picked photo using the zxing worker and GTIN check digit. */
import { isGtin } from "@/lib/barcode/gtin";
import type { ScanReply, ScanRequest } from "@/lib/barcode/client";

export const STILL_MAX_SIDE = 1600;
export const STILL_DECODE_MS = 5000;
type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "addEventListener" | "removeEventListener">;
export type StillDeps = {
  createWorker?: () => WorkerLike;
  toImageData?: (file: Blob, maxSide: number) => Promise<ImageData>;
  timeoutMs?: number;
};

export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function canvasImageData(file: Blob, maxSide: number): Promise<ImageData> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const size = fitWithin(bitmap.width, bitmap.height, maxSide);
    const canvas = typeof OffscreenCanvas === "function"
      ? new OffscreenCanvas(size.width, size.height)
      : Object.assign(document.createElement("canvas"), size);
    const context = canvas.getContext("2d", { willReadFrequently: true }) as
      CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!context) throw new Error("No 2D canvas.");
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    return context.getImageData(0, 0, size.width, size.height);
  } finally { bitmap.close(); }
}

export function gtinFromReply(reply: ScanReply): string | null {
  if (reply.error) return null;
  const codes = new Set(reply.results.map((r) => r.text.trim()).filter(isGtin));
  return codes.size === 1 ? [...codes][0] : null;
}

export async function readBarcodeFromStill(file: Blob, deps: StillDeps = {}): Promise<string | null> {
  let worker: WorkerLike | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const data = await (deps.toImageData ?? canvasImageData)(file, STILL_MAX_SIDE);
    const live = worker = (deps.createWorker ?? (() => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })))();
    const reply = await new Promise<ScanReply | null>((resolve) => {
      const onMessage = (event: Event) => {
        const answer = (event as MessageEvent<ScanReply>).data;
        if (answer?.id !== 1) return;
        live.removeEventListener("message", onMessage);
        resolve(answer);
      };
      live.addEventListener("message", onMessage);
      timer = setTimeout(() => { live.removeEventListener("message", onMessage); resolve(null); }, deps.timeoutMs ?? STILL_DECODE_MS);
      live.postMessage({ id: 1, data } satisfies ScanRequest);
    });
    return reply ? gtinFromReply(reply) : null;
  } catch { return null; }
  finally { if (timer) clearTimeout(timer); worker?.terminate(); }
}

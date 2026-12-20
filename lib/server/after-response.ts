import { after } from "next/server";

export function afterResponse(task: () => Promise<void>): void {
  try { after(task); } catch (error) {
    console.warn("[after-response] no request scope; skipping deferred task", {
      error: error instanceof Error ? error.message.slice(0, 120) : "unknown error",
    });
  }
}

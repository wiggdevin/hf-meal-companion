"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ButtonStatus } from "@/components/ui/Button";
import { confirmHaptic } from "@/lib/haptics";

export const CONFIRM_MS = 1_600, ERROR_MS = 2_400;
export function useButtonStatus() {
  const [status, setStatus] = useState<ButtonStatus>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null), busy = useRef(false);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const settle = useCallback((next: ButtonStatus, ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    setStatus(next); timer.current = setTimeout(() => setStatus("idle"), ms);
  }, []);
  const run = useCallback(async <T,>(op: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> => {
    if (busy.current) return { ok: false, error: new Error("Already running.") };
    busy.current = true; if (timer.current) clearTimeout(timer.current); setStatus("pending");
    try { const value = await op(); confirmHaptic(); settle("success", CONFIRM_MS); return { ok: true, value }; }
    catch (error) { settle("error", ERROR_MS); return { ok: false, error }; }
    finally { busy.current = false; }
  }, [settle]);
  const reset = useCallback(() => { if (timer.current) clearTimeout(timer.current); setStatus("idle"); }, []);
  return { status, run, reset } as const;
}

"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { confirmHaptic } from "@/lib/haptics";
import { CloseIcon } from "@/components/ui/CloseButton";
import Toast from "@/components/ui/Toast";
import styles from "./ActionFeedback.module.css";

export type ActionFeedbackPhase = "idle" | "pending" | "success" | "changed" | "failed";
export type ActionFeedbackTone = "success" | "changed" | "error";
export type ActionFeedbackNotice = { tone: ActionFeedbackTone; message: string; action?: { label: string; action: () => void } };
export type ActionFeedbackOptions = {
  kind: "commit" | "change"; successMessage?: string; confirm?: "control" | "notice";
  failureMessage?: string | ((error: unknown) => string); undo?: { label?: string; action: () => void };
  key?: string; queue?: boolean; stale?: () => boolean;
};
export type ActionFeedbackResult<T> = { ok: true; value: T } | { ok: false; error: unknown };
export const COMMIT_FEEDBACK_MS = 1_600;
const CHANGE_MS = 4_000;
const NOTICE_MS = 5_000, DEFAULT_FAILURE = "That did not save. Try again.";

export function feedbackStateProps(phase: ActionFeedbackPhase | undefined) {
  const state = phase && phase !== "idle" ? phase : undefined;
  return { className: styles.control, "data-feedback-state": state, "aria-busy": state === "pending" ? true : undefined } as const;
}

export function useActionFeedback() {
  const [phase, setPhase] = useState<ActionFeedbackPhase>("idle");
  const [notice, setNotice] = useState<ActionFeedbackNotice | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const phaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null), noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRun = useRef<Promise<ActionFeedbackResult<unknown>> | null>(null);
  const shown = useRef<ActionFeedbackNotice | null>(null);
  const errorUnder = useRef(new WeakMap<ActionFeedbackNotice, ActionFeedbackNotice>());
  // A write can finish after its screen has closed. No timer starts then, because nothing would clear it.
  const gone = useRef(false);
  const later = useCallback((done: () => void, ms: number) => (gone.current ? null : setTimeout(done, ms)), []);

  const show = useCallback((next: ActionFeedbackNotice | null, ms?: number) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = null; shown.current = next; setNotice(next);
    if (next && ms !== undefined) noticeTimer.current = later(() => {
      if (shown.current === next) { shown.current = null; setNotice(null); }
    }, ms);
  }, [later]);
  useEffect(() => {
    gone.current = false; // Strict Mode cleans up once and runs this again on the same refs.
    return () => {
      gone.current = true;
      if (phaseTimer.current) clearTimeout(phaseTimer.current);
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);
  const dismiss = useCallback(() => show(null), [show]);
  const notify = useCallback((next: ActionFeedbackNotice) => {
    show(next, next.tone === "error" ? undefined : next.action ? NOTICE_MS : COMMIT_FEEDBACK_MS);
  }, [show]);

  const run = useCallback(function run<T>(op: () => Promise<T>, options: ActionFeedbackOptions): Promise<ActionFeedbackResult<T>> {
    if (activeRun.current) {
      return options.queue ? activeRun.current.then(() => run(op, options)) : activeRun.current as Promise<ActionFeedbackResult<T>>;
    }
    if (phaseTimer.current) clearTimeout(phaseTimer.current);
    phaseTimer.current = null;
    const keepError = options.queue === true && shown.current?.tone === "error";
    if (!keepError) show(null);
    setActiveKey(options.key ?? null); setPhase("pending");
    const execution = (async (): Promise<ActionFeedbackResult<T>> => {
      try {
        await Promise.resolve();
        if (options.stale?.()) { setPhase("idle"); return { ok: false, error: new Error("Stale write not sent.") }; }
        const value = await op();
        if (options.stale?.()) { setPhase("idle"); return { ok: true, value }; }
        const nextPhase = options.kind === "commit" ? "success" : "changed";
        const duration = options.kind === "commit" ? COMMIT_FEEDBACK_MS : CHANGE_MS;
        setPhase(nextPhase); if (options.kind === "commit") confirmHaptic();
        const toast = options.undo !== undefined || options.confirm === "notice";
        const undo = options.undo ? { label: options.undo.label ?? "Undo", action: options.undo.action } : undefined;
        const cur = shown.current;
        const standing = keepError && cur?.tone === "error" ? errorUnder.current.get(cur) ?? cur : null;
        if (toast && options.successMessage && !standing) {
          show({ tone: nextPhase, message: options.successMessage, action: undo }, undo ? NOTICE_MS : duration);
        } else if (toast && options.successMessage && standing && undo && !standing.action) {
          const both: ActionFeedbackNotice = {
            tone: "error", message: `${standing.message} ${options.successMessage}`,
            action: { label: undo.label, action: () => { undo.action(); if (!shown.current || shown.current === both) show(standing); } },
          };
          errorUnder.current.set(both, standing); show(both);
          noticeTimer.current = later(() => { if (shown.current === both) show(standing); }, NOTICE_MS);
        }
        phaseTimer.current = later(() => setPhase("idle"), duration);
        return { ok: true, value };
      } catch (error) {
        if (options.stale?.()) { setPhase("idle"); return { ok: false, error }; }
        const msg = typeof options.failureMessage === "function" ? options.failureMessage(error) : options.failureMessage ?? DEFAULT_FAILURE;
        setPhase("failed"); show({ tone: "error", message: msg });
        phaseTimer.current = later(() => setPhase("idle"), NOTICE_MS);
        return { ok: false, error };
      } finally { activeRun.current = null; }
    })();
    activeRun.current = execution; return execution;
  }, [show, later]);

  const phaseFor = (key: string): ActionFeedbackPhase => (activeKey === key ? phase : "idle");
  return {
    phase, notice, dismiss, notify, run, phaseFor,
    controlPropsFor: (key: string) => ({ ...feedbackStateProps(phaseFor(key)), disabled: phase === "pending" }),
    controlProps: { ...feedbackStateProps(phase), disabled: phase === "pending" },
  } as const;
}

export default function ActionFeedbackToast({ notice, placement = "bottom", onDismiss, action, detail }: {
  notice: ActionFeedbackNotice | null; placement?: "top" | "bottom"; onDismiss: () => void;
  action?: ActionFeedbackNotice["action"]; detail?: string;
}) {
  if (!notice) return null;
  const act = action ?? notice.action;
  return <div className={`${styles.host} ${styles[placement]}`}>
    <Toast role={notice.tone === "error" ? "alert" : "status"} className={`${styles.notice} ${styles[notice.tone]}`}>
      <span>{notice.message}</span>{detail && <span>{detail}</span>}
      {act && <button type="button" className={styles.action} onClick={() => { onDismiss(); act.action(); }}>{act.label}</button>}
      <button type="button" className={styles.dismiss} aria-label="Dismiss notification" onClick={onDismiss}><CloseIcon /></button>
    </Toast>
  </div>;
}

import { act, render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { vi } from "vitest";
import { CoachMessageExtras } from "@/components/CoachChat";
import CoachShell from "@/components/coach/CoachShell";
import type { CoachAttachment } from "@/lib/coach/attachments";
import type { CachedMessage } from "@/lib/coach-client";
import type { CoachMessageView } from "@/lib/coach/message-view";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { tap } from "./_w4c3_dom";
export * from "./_w4c3_dom";
export const SHELL_THREAD = "4f1b1a2c-0000-4000-8000-000000000001";
export const UNDO_THREAD = "3f1b1a2c-0000-4000-8000-000000000001";
export const UNDO_MESSAGE = "3f1b1a2c-0000-4000-8000-0000000000aa";
export const bindTestAccount = (userId = "user-1") => { unbindAccount(); bindAccount(userId); };
export const sendViaDock = (text: string) =>
  act(() => window.dispatchEvent(new CustomEvent("coach:dock-submit", { detail: { text } })));
export const makeTurn = (over: Partial<CoachTurnResponse> = {}): CoachTurnResponse => ({
  threadId: SHELL_THREAD, suggestions: [], actions: [], draft: null, deflected: false,
  toolsUsed: [], model: { provider: "gemini", modelId: "" }, messages: [], ...over,
});
export const makePage = <M,>(messages: M[], over: {
  id?: string; title?: string | null; kind?: string; lastMessageAt?: string | null; cleared?: boolean;
} = {}) => ({
  thread: { id: over.id ?? UNDO_THREAD, title: over.title ?? null,
    kind: over.kind ?? "chat", lastMessageAt: over.lastMessageAt ?? null },
  messages, cleared: over.cleared ?? true,
});
export const makeMessages = (start: number, count: number): CachedMessage[] => Array.from({ length: count }, (_, i) => ({
  id: `message-${start + i}`, role: "assistant" as const, content: `Message ${start + i}`, seq: start + i,
}));
export function setScrollGeometry(el: HTMLElement, v: { scrollHeight: number; clientHeight: number; scrollTop: number }) {
  let [top, height] = [v.scrollTop, v.scrollHeight];
  Object.defineProperties(el, {
    scrollHeight: { configurable: true, get: () => height }, clientHeight: { configurable: true, get: () => v.clientHeight },
    scrollTop: { configurable: true, get: () => top, set: (n: number) => { top = n; } },
  });
  return { top: () => top, setHeight: (n: number) => { height = n; }, setTop: (n: number) => { top = n; } };
}
export function stubResizeObserver() {
  let resize!: ResizeObserverCallback;
  vi.stubGlobal("ResizeObserver", class {
    constructor(cb: ResizeObserverCallback) { resize = cb; }
    observe() {} disconnect() {}
  });
  return () => resize;
}
type ShellProps = ComponentProps<typeof CoachShell>;
export function renderShell(opts: {
  userId?: string; threadId?: string | null; onThreadOpened?: ShellProps["onThreadOpened"];
  ask?: string; attach?: { attachment: CoachAttachment; label: string; button?: string };
  toolbar?: ShellProps["toolbar"]; renderExtras?: ShellProps["renderExtras"]; clickAsk?: boolean;
  extras?: boolean | { tz?: string; commitCapture?: unknown; deleteEntry?: (d: string, id: string) => Promise<void> };
} = {}) {
  const extra = typeof opts.extras === "object" ? opts.extras : {};
  const toolbar = opts.toolbar ?? (opts.ask || opts.attach ? (c) => <>
    {opts.ask && <button type="button" onClick={() => c.sendText(opts.ask!)}>Ask</button>}
    {opts.attach && <button type="button" onClick={() => c.sendAttachment(opts.attach!.attachment, opts.attach!.label)}>
      {opts.attach.button ?? "Attach photo"}</button>}
  </> : undefined);
  const renderExtras = opts.renderExtras ?? (opts.extras ? (msg, c, msgs, applyAction, _s, rules) => (
    <CoachMessageExtras message={msg as CoachMessageView} messages={msgs as CoachMessageView[]}
      tz={extra.tz ?? "America/Denver"} onAttachment={c.sendAttachment} onBlockStatus={c.onBlockStatus}
      onSearchManually={vi.fn()} applyAction={applyAction} rules={rules}
      commitCapture={extra.commitCapture as never} deleteEntry={extra.deleteEntry} />
  ) : undefined);
  const view = render(<CoachShell userId={opts.userId ?? "user-1"} threadId={opts.threadId ?? null}
    onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} onThreadOpened={opts.onThreadOpened}
    toolbar={toolbar} renderExtras={renderExtras} />);
  if (opts.clickAsk) tap("Ask");
  return view;
}

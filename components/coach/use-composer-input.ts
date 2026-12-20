"use client";
import { useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
export const canShowRecord = (draft: string, start: number | null, end: number | null) =>
  !draft || start === null || end === null || (start === end && end === draft.length);
export function useComposerInput(disabled: boolean, onSend: (text: string) => void | boolean) {
  const input = useRef<HTMLTextAreaElement>(null), composing = useRef(false);
  const recordPointerDown = useRef(false), cancelledPointerClick = useRef(false), wasListening = useRef(false);
  const [draft, setDraft] = useState(""), [editing, setEditing] = useState(false), [caretAtEnd, setCaretAtEnd] = useState(true);
  const [listening, setListening] = useState(false), [reviewNeeded, setReviewNeeded] = useState(false);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const send = (text: string) => {
    if (!text.trim() || disabled || listening || reviewNeeded || onSend(text) === false || !input.current) return;
    input.current.value = ""; setDraft(""); setEditing(false); setCaretAtEnd(true);
  };
  const readCaret = (e: { currentTarget: HTMLTextAreaElement }) => {
    setEditing(true); setCaretAtEnd(canShowRecord(e.currentTarget.value, e.currentTarget.selectionStart, e.currentTarget.selectionEnd));
  };
  const readBox = () => input.current?.value ?? "";
  return {
    input, draft, editing, caretAtEnd, listening, reviewNeeded, micNotice, readBox, send,
    textEvents: {
      onChange: (e: { currentTarget: HTMLTextAreaElement }) => { setDraft(e.currentTarget.value); readCaret(e); },
      onFocus: readCaret, onClick: readCaret, onSelect: readCaret, onKeyUp: readCaret,
      onBlur: (e: FocusEvent<HTMLTextAreaElement>) => {
        if (!recordPointerDown.current && !(e.relatedTarget as HTMLElement | null)?.closest?.("[data-composer-action]")) setEditing(false);
      },
      onCompositionStart: () => { composing.current = true; }, onCompositionEnd: () => { composing.current = false; },
      onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === "Enter" && !e.shiftKey && !composing.current && !e.nativeEvent.isComposing && e.keyCode !== 229) {
          e.preventDefault(); send(e.currentTarget.value);
        }
      },
    },
    micEvents: {
      readBox, onSend: send, reviewNeeded, onNotice: setMicNotice,
      writeBox: (t: string) => { if (input.current) input.current.value = t; setDraft(t); setCaretAtEnd(true); },
      onReviewNeeded: (n: boolean) => { setReviewNeeded(n); if (!n) setEditing(false); },
      readyToSend: Boolean(draft.trim()) && (!editing || !caretAtEnd),
      onRecordPointerDown: () => { cancelledPointerClick.current = false; recordPointerDown.current = true; },
      onRecordPointerDone: () => { recordPointerDown.current = false; cancelledPointerClick.current = true; },
      onActionStart: () => { cancelledPointerClick.current = false; },
      onActionClick: (detail: number) => {
        recordPointerDown.current = false; const cancelled = cancelledPointerClick.current;
        cancelledPointerClick.current = false; return cancelled && detail > 0;
      },
      onActionPointerUp: (e: PointerEvent<HTMLElement>) => {
        const b = e.currentTarget.getBoundingClientRect();
        const out = e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom;
        if (out) { recordPointerDown.current = false; cancelledPointerClick.current = true; }
        return out;
      },
      onListening: (locked: boolean) => {
        setListening(locked); if (wasListening.current && !locked) setEditing(false); wasListening.current = locked;
      },
    },
  };
}

"use client";
import { useRef, useState, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import Button from "@/components/ui/Button";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import { useFocusOnStep } from "./ui";

/** A button that takes something away. It asks first, and waits while the answer is carried out. */
export default function AskFirst({ label, title, confirmLabel, onConfirm, children }: {
  label: string; title: string; confirmLabel: string; onConfirm: () => void | Promise<void>; /** What goes and what stays. */ children: ReactNode;
}) {
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), button = useRef<HTMLButtonElement>(null);
  useFocusOnStep(busy, () => (busy ? null : button.current)); // A browser takes the keyboard off a button that waits disabled.
  const confirm = async () => { setAsking(false); setBusy(true); await onConfirm(); setBusy(false); };
  return <div><Button ref={button} variant="ghost" status={busy ? "pending" : "idle"} onClick={() => setAsking(true)}>{label}</Button>
    <AnimatePresence>{asking && <ConfirmSheet key="ask" title={title} confirmLabel={confirmLabel} cancelLabel="Keep it" destructive
      onConfirm={() => { void confirm(); }} onCancel={() => setAsking(false)}>{children}</ConfirmSheet>}</AnimatePresence></div>;
}

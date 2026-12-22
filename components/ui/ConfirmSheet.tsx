"use client";
import type { ReactNode } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";

export default function ConfirmSheet({ title, children, confirmLabel, cancelLabel = "Cancel", destructive = false, busy = false, onConfirm, onCancel }: {
  title: string; children: ReactNode; confirmLabel: string; cancelLabel?: string; destructive?: boolean;
  /** The answer is being carried out: the question stays, and takes no second one. */
  busy?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const held = busy ? { "aria-disabled": true, "aria-busy": true } : {};
  const [confirm, cancel] = [onConfirm, onCancel].map((act) => () => { if (!busy) act(); });
  return <Sheet title={title} onClose={cancel} footer={<div className="flex flex-col gap-2.5">
    <Button variant={destructive ? "danger" : "primary"} size="lg" block {...held} onClick={confirm}>{confirmLabel}</Button>
    <Button variant="tertiary" block {...held} onClick={cancel}>{cancelLabel}</Button></div>}>
    <div className="px-0.5 text-body text-graphite [text-wrap:pretty]">{children}</div></Sheet>;
}

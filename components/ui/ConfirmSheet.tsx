"use client";
import type { ReactNode } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";

export default function ConfirmSheet({ title, children, confirmLabel, cancelLabel = "Cancel", destructive = false, onConfirm, onCancel }: {
  title: string; children: ReactNode; confirmLabel: string; cancelLabel?: string; destructive?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return <Sheet title={title} onClose={onCancel} footer={<div className="flex flex-col gap-2.5">
    <Button variant={destructive ? "danger" : "primary"} size="lg" block onClick={onConfirm}>{confirmLabel}</Button>
    <Button variant="tertiary" block onClick={onCancel}>{cancelLabel}</Button></div>}>
    <div className="px-0.5 text-body text-graphite [text-wrap:pretty]">{children}</div></Sheet>;
}

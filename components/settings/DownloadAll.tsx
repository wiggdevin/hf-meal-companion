"use client";
import { useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import type { AccountHandle } from "@/lib/device/account";
import { downloadEverything, IncompleteExport } from "@/lib/export-client";

/** One file with everything. The button says "Downloaded" only when no part is missing from it. */
export default function DownloadAll({ account, disabled, onRunning }: { account: AccountHandle | null; disabled?: boolean; onRunning?: (on: boolean) => void }) {
  const all = useButtonStatus(), [problem, setProblem] = useState<unknown>(null);
  const download = async () => {
    setProblem(null); onRunning?.(true);
    const out = await all.run(async () => { if (!account) throw new Error("no account"); await downloadEverything(account); });
    onRunning?.(false);
    if (!out.ok) setProblem(out.error);
  };
  return <div className="flex flex-col gap-2">
    <p className="m-0 text-caption font-normal text-graphite">One file with your meals, training, shopping, coach chats and everything else. It starts with a list of what it leaves out, such as photos.</p>
    <Button variant="secondary" block status={all.status} confirmLabel="Downloaded" disabled={disabled} onClick={() => void download()}>Download all my data</Button>
    {problem instanceof IncompleteExport ? <Notice tone="attention" title="Some parts are missing from your file.">
      {`We could not read: ${problem.message}. The rest is in the file. Try again in a few minutes.`}</Notice>
      : problem !== null && <Notice tone="error" title="Could not download. Try again." />}
  </div>;
}

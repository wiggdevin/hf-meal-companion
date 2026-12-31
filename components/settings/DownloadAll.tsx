"use client";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { downloadEverything } from "@/lib/export-client";
import ExportOutcome, { type Exporting } from "./ExportOutcome";

/** One file with everything. */
export default function DownloadAll({ of, disabled, onRunning }: { of: Exporting; disabled?: boolean; onRunning?: (on: boolean) => void }) {
  const all = useButtonStatus();
  const download = async () => { onRunning?.(true); await of.get(all, (h) => downloadEverything(h)); onRunning?.(false); };
  return <div className="flex flex-col gap-2">
    <p className="m-0 text-caption font-normal text-graphite">One file with your meals, training, shopping, coach chats and everything else. It starts with a list of what it leaves out, such as photos.</p>
    <AutoHeight><div className="flex flex-col gap-2">
      <Button variant="secondary" block status={all.status} confirmLabel="Ready" disabled={disabled} onClick={() => void download()}>Download all my data</Button>
      <ExportOutcome of={of} />
    </div></AutoHeight>
  </div>;
}

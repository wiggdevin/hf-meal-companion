"use client";

import { useState } from "react";
import { currentAccountOrNull } from "@/lib/device/account";
import { downloadExport, type ExportKind } from "@/lib/export-client";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import DateField from "@/components/ui/DateField";
import Disclosure from "@/components/ui/Disclosure";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import DownloadAll from "@/components/settings/DownloadAll";
import ExportOutcome, { useExport } from "@/components/settings/ExportOutcome";

export default function ExportCard() {
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [account] = useState(currentAccountOrNull), all = useExport(account), out = useExport(account), [reading, setReading] = useState(false);
  // One at a time: a phone can show one share menu.
  const meals = useButtonStatus(), progress = useButtonStatus(), busy = [meals.status, progress.status].includes("pending");
  const download = (kind: ExportKind) => void out.get(kind === "meals" ? meals : progress, async (h) => ({ file: await downloadExport(h, kind, from, to) }));
  return (
    <Disclosure variant="row" heading={3} title="Download your data" titleClassName="text-body font-normal text-charcoal" bodyClassName="flex flex-col gap-3 pb-4 pt-1">
      <DownloadAll of={all} disabled={busy} onRunning={setReading} />
      <p className="m-0 pt-2 text-caption font-normal text-graphite">Or take your logged meals and your daily totals as spreadsheets. Leave the dates empty for the whole log.</p>
      <div className="flex gap-2">
        {([["From", from, setFrom], ["To", to, setTo]] as const).map(([label, value, set]) => (
          <label key={label} className="flex flex-1 flex-col gap-1">
            <span className="text-eyebrow-sm uppercase tracking-[0.2em] text-muted">{label}</span>
            <DateField label={label} value={value} onChange={(next) => set(next ?? "")} allowClear placeholder="Any day" className="h-12 px-3 text-caption text-charcoal" />
          </label>
        ))}
      </div>
      <AutoHeight><div className="flex flex-col gap-2">
        <Button variant="tertiary" block status={meals.status} disabled={reading || progress.status === "pending"} confirmLabel="Ready" onClick={() => download("meals")}>Download meals CSV</Button>
        <Button variant="tertiary" block status={progress.status} disabled={reading || meals.status === "pending"} confirmLabel="Ready" onClick={() => download("progress")}>Download daily progress CSV</Button>
        <ExportOutcome of={out} />
      </div></AutoHeight>
    </Disclosure>
  );
}

"use client";

import { useState } from "react";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { downloadExport, type ExportKind } from "@/lib/export-client";
import Button from "@/components/ui/Button";
import DateField from "@/components/ui/DateField";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import DownloadAll from "@/components/settings/DownloadAll";
import { useButtonStatus } from "@/components/ui/useButtonStatus";

export default function ExportCard() {
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [account] = useState(currentAccountOrNull), [failed, setFailed] = useState(false);
  const meals = useButtonStatus(), progress = useButtonStatus();
  const download = (kind: ExportKind) => {
    if (!account || !isCurrent(account)) { setFailed(true); return; }
    setFailed(false);
    void (kind === "meals" ? meals : progress).run(() => downloadExport(account, kind, from, to)).then((o) => !o.ok && setFailed(true));
  };
  return (
    <Disclosure variant="row" heading={3} title="Download your data" titleClassName="text-body font-normal text-charcoal" bodyClassName="flex flex-col gap-3 pb-4 pt-1">
      <DownloadAll account={account} />
      <p className="m-0 pt-2 text-caption font-normal text-graphite">Or take your logged meals and your daily totals as spreadsheets. Leave the dates empty for the whole log.</p>
      <div className="flex gap-2">
        {([["From", from, setFrom], ["To", to, setTo]] as const).map(([label, value, set]) => (
          <label key={label} className="flex flex-1 flex-col gap-1">
            <span className="text-eyebrow-sm uppercase tracking-[0.2em] text-muted">{label}</span>
            <DateField label={label} value={value} onChange={(next) => set(next ?? "")} allowClear placeholder="Any day" className="h-12 px-3 text-caption text-charcoal" />
          </label>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <Button variant="tertiary" block status={meals.status} confirmLabel="Downloaded" onClick={() => download("meals")}>Download meals CSV</Button>
        <Button variant="tertiary" block status={progress.status} confirmLabel="Downloaded" onClick={() => download("progress")}>Download daily progress CSV</Button>
      </div>
      {failed && <Notice tone="error" title="Could not download. Try again." />}
    </Disclosure>
  );
}

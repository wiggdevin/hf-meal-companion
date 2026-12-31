"use client";
import Disclosure from "@/components/ui/Disclosure";
import { linePaths, paddedRange, plotBox } from "@/lib/charts/geometry";
import type { TrainingHistory } from "@/lib/training/records";
import { Aside, H3_CLS, LIST_CLS, RowText, Stack, TraceSvg } from "./ui";

const [WIDTH, HEIGHT, SHOWN] = [320, 72, 10];
const Rows = ({ rows }: { rows: { id?: string; title: string; meta: string }[] }) => <ul className={LIST_CLS}>
  {rows.map((r) => <li key={r.id ?? r.meta} className="flex py-2"><RowText title={r.title} meta={r.meta} /></li>)}</ul>;
/** The records, the weeks and then every day, the newest first. */
export default function HistoryBody({ about, records, weeks, days }: TrainingHistory) {
  const range = weeks && paddedRange(weeks.points);
  return <Stack gap={4}><Aside>{about}</Aside>
    {records.length > 0 && <section aria-label="Records"><h3 className={H3_CLS}>Records</h3><Rows rows={records} /></section>}
    {weeks && range && <Stack gap={2}><TraceSvg width={WIDTH} height={HEIGHT} label={weeks.text}
      paths={linePaths(weeks.points, plotBox(WIDTH, HEIGHT, { top: 4, bottom: 4 }), ...range, Infinity)} /><Aside>{weeks.text}</Aside></Stack>}
    {days.length > 0 && <section aria-label="Every day"><h3 className={H3_CLS}>By date</h3><Rows rows={days.slice(0, SHOWN)} />
      {days.length > SHOWN && <Disclosure title={`${days.length - SHOWN} earlier`} variant="row" keepMounted={false}><Rows rows={days.slice(SHOWN)} /></Disclosure>}</section>}
  </Stack>;
}

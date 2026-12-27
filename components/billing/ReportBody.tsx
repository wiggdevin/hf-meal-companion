import type { ReactNode } from "react";
import { BODY, Section } from "@/components/billing/BillingPage";
import { LB_PER_KG } from "@/lib/health/units";
import type { AdvancedReport, ReportAverage, ReportPeriod } from "@/lib/server/reports/advanced";
import { monthDay } from "@/lib/trends/series";

/** The fewest counted days behind an average of the whole period (`lib/server/reports/advanced.ts`). */
const PERIOD_MINIMUM = 7;
const MACROS = [["kcal", "Calories", "kcal"], ["protein", "Protein", "g"], ["carbs", "Carbs", "g"], ["fat", "Fat", "g"]] as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const CAPTION = "m-0 text-caption text-muted";

const whole = (n: number) => Math.round(n).toLocaleString("en-US");
const dayCount = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const range = (p: ReportPeriod) => `${monthDay(p.start)} to ${monthDay(p.end)}`;

/** The change from the period before, or why there is none. */
function change(current: ReportAverage, previous: ReportAverage, unit: string): string {
  if (current.average === null) return `${current.days} of ${PERIOD_MINIMUM} days needed`;
  const target = current.target === null ? "" : `Target ${whole(current.target)} ${unit}. `;
  if (previous.average === null) return `${target}Nothing to compare with yet`;
  const by = current.average - previous.average;
  return target + (by === 0 ? "Same as before" : `${whole(Math.abs(by))} ${unit} ${by > 0 ? "more" : "less"} than before`);
}

const Fact = ({ label, value, note }: { label: string; value: ReactNode; note?: string }) => <div className="flex min-w-0 flex-col gap-0.5">
  <dt className="text-caption text-muted">{label}</dt>
  <dd className="m-0 flex flex-col gap-0.5"><span className="numeral text-numeral-md text-charcoal">{value}</span>
    {note && <span className="text-caption text-graphite">{note}</span>}</dd></div>;

type Row = { name: string; kcal: ReportAverage; protein: ReportAverage };

/** Average calories and protein for a few spans of time, with a bar for the calories. */
function Comparison({ title, span, rows }: { title: string; span: string; rows: Row[] }) {
  const most = Math.max(0, ...rows.map((row) => row.kcal.average ?? 0));
  if (most === 0) return <Section title={title}><p className={CAPTION}>Not enough logged days yet.</p></Section>;
  const head = "pb-1 text-right font-normal text-muted";
  return <Section title={title}>
    <table className="w-full text-caption text-charcoal tabular-nums">
      <caption className="sr-only">{`${title}: averages a day`}</caption>
      <thead><tr><th scope="col" className="pb-1 text-left font-normal text-muted">{span}</th>
        <th scope="col" className={head}>Calories</th><th scope="col" className={head}>Protein</th></tr></thead>
      <tbody>{rows.map(({ name, kcal, protein }) => <tr key={name} className="border-t border-hairline">
        <th scope="row" className="w-1/2 py-2 pr-3 text-left font-medium">{name}
          {kcal.average !== null && <span aria-hidden="true" className="mt-1.5 block h-1.5 rounded-full bg-charcoal"
            style={{ width: `${Math.round((kcal.average / most) * 100)}%` }} />}</th>
        {kcal.average === null
          ? <td colSpan={2} className="py-2 text-right text-muted">{`Too few days (${kcal.days})`}</td>
          : <><td className="py-2 text-right">{whole(kcal.average)}</td>
            <td className="py-2 text-right">{protein.average === null ? "–" : `${whole(protein.average)} g`}</td></>}
      </tr>)}</tbody>
    </table>
  </Section>;
}

function weightWords(kgPerWeek: number, metric: boolean): string {
  const perWeek = Math.round(kgPerWeek * (metric ? 1 : LB_PER_KG) * 10) / 10;
  if (perWeek === 0) return "Steady";
  return `${perWeek > 0 ? "Up" : "Down"} ${Math.abs(perWeek)} ${metric ? "kg" : "lb"} a week`;
}

export default function ReportBody({ report, metric }: { report: AdvancedReport; metric: boolean }) {
  const { macros, calorieTarget: target, weight } = report;
  const kcal = macros.kcal.current;
  return <>
    <p className={`${CAPTION} px-1`}>
      {`${range(report.period)}, compared with ${range(report.previousPeriod)}. You logged something on ${report.loggedDays} of 28 days.`}</p>
    {kcal.average === null && <Section title="Your report is still filling up"><p className={BODY}>
      {`It needs ${PERIOD_MINIMUM} days with complete amounts, and has ${kcal.days}. Days with an unknown amount are left out, never counted as zero.`}
    </p></Section>}
    <Section title="Your average day">
      <dl className="m-0 grid grid-cols-2 gap-4">{MACROS.map(([key, label, unit]) => {
        const { current, previous } = macros[key];
        return <Fact key={key} label={label} value={current.average === null ? "–" : `${whole(current.average)} ${unit}`}
          note={change(current, previous, unit)} />;
      })}</dl>
    </Section>
    <Section title="Close to your calorie target">
      {target.days === 0 ? <p className={CAPTION}>No complete day with a target yet.</p> : <>
        <dl className="m-0 grid grid-cols-3 gap-3"><Fact label="Close" value={target.near} />
          <Fact label="Above" value={target.above} /><Fact label="Below" value={target.below} /></dl>
        <p className={CAPTION}>{`Close means within 10% of the target. Out of ${dayCount(target.days)}.`}</p></>}
    </Section>
    <Comparison title="Week by week" span="Week" rows={report.weeks.map((week) => ({ ...week, name: range(week) }))} />
    <Comparison title="By weekday" span="Weekday" rows={report.weekdays.map((day) => ({ ...day, name: WEEKDAYS[day.weekday] }))} />
    <Section title="Weight trend">
      {weight === null ? <p className={CAPTION}>It needs weigh-ins on at least four days over two weeks.</p> : <>
        <p className="m-0 numeral text-numeral-md text-charcoal">{weightWords(weight.kgPerWeek, metric)}</p>
        <p className={CAPTION}>{`From ${weight.weighIns} days with a weigh-in.`}</p></>}
    </Section>
    <p className={`${CAPTION} px-1`}>This report only adds up what you logged. It is not medical advice, and it changes none of your targets.</p>
  </>;
}

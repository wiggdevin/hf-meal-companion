"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { DailyHealthRow } from "@/lib/health/contract";
import type { WaterRead } from "@/lib/water-client";
import { formatWater } from "@/lib/water-units";
import { clock } from "@/components/today/overview/NextMealRow";
import { Icon, Kit, Wordmark } from "./Kit";
import Score from "./Score";

type Props = {
  row: DailyHealthRow | null; water?: WaterRead; minutes?: number; protein: number; partial: boolean;
  next: { name: string; time: string } | null; onWater: () => void; onPlan: () => void; onScore: () => void;
};

function LockPreview({ row, minutes, protein, partial, onScore }: Props) {
  const [hidden, setHidden] = useState(true);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 1000 * 15);
    return () => window.clearInterval(tick);
  }, []);
  return <div className="lockwall metal">
    <div className="lockclock"><small>{now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</small>
      <b>{now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/ [AP]M$/, "")}</b>
    </div>
    <button className="privacySwitch" type="button" aria-pressed={hidden} onClick={() => setHidden(!hidden)}>
      {hidden ? "Show readings" : "Hide readings"}
    </button>
    <div className="lockset">
      {hidden ? <div className="pill">Readings hidden <Icon name="moon" /></div>
        : <Score row={row} minutes={minutes} protein={protein} partial={partial} onOpen={onScore} />}
    </div>
  </div>;
}

/** A preview never posts the account's health or social information to a real Lock Screen. */
export default function Widgets(props: Props) {
  const { row, minutes, water, next, onPlan, onWater } = props;
  const [locked, setLocked] = useState(false);
  return <Kit screen="widgets">
    <div className="screen">
      <div className="widgetTitle"><Wordmark /><button type="button" aria-pressed={locked} onClick={() => setLocked(!locked)}>
        {locked ? "Back to widgets" : "Lock Screen preview"} <Icon name="launch" size={16} /></button></div>
      {locked ? <LockPreview {...props} /> : <div className="widgetSet">
        <Link href="/foods#recipes" className="pill timer"><Icon name="timer" size={38} />
          <span>Cook mode<small>Start a timer in a recipe</small></span><Icon name="next" /></Link>
        <Link href="/train" className="pill run"><div><Icon name="walk" size={48} /><small>Training</small></div>
          <div><b>{minutes == null ? "—" : minutes + " min"}</b>
            <small>{row?.steps?.toLocaleString() ?? "—"} steps</small>
            <small>{row?.active_kcal == null ? "—" : Math.round(row.active_kcal)} active kcal</small></div></Link>
        <Link href="/train" className="pill heart"><Icon name="heart" size={25} />
          <b>{row?.resting_heart_rate == null ? "—" : Math.round(row.resting_heart_rate)}</b> bpm
          <small>Resting heart rate</small></Link>
        <button type="button" className="pill water" onClick={onWater}>
          <span className="row"><b>{water ? formatWater(water.cups, water.unit) : "—"}</b>Water</span>
          {water && water.goal > 0 && <span className="track" aria-hidden="true"><i style={{ width: Math.min(100, water.cups * 100 / water.goal) + "%" }} /></span>}
        </button>
        <Link className="pill friend" href="/community"><span className="row"><b>Community</b><Icon name="send" /></span></Link>
        <button type="button" className="pill sunset" onClick={onPlan}>
          <span className="row"><b>Next meal</b><span>{next ? clock(next.time) : "Plan"}</span></span>
          <span className="daylight" aria-hidden="true"><i /><i /><i /></span><span>{next?.name ?? "View your day"}</span></button>
        <Link className="pill audio" href="/coach"><b>JADOS</b><Icon name="wave" />Ask Dash <Icon name="mic" /></Link>
      </div>}
    </div>
  </Kit>;
}

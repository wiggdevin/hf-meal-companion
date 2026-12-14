"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import type { CraftIntent, CraftRef } from "@/lib/coach/craft-intent";
import { readCraftActivity, type ActivityIntent, type Result } from "@/lib/coach/craft-activity";
import { generateProgram, readProgram, saveProgram } from "@/lib/training/strength-program";
import { confirmShare } from "@/lib/training/shares-client";
import { CardFace } from "@/components/training/ActivityShares";
import { preferredDistance } from "@/components/training/units";
import NutritionReview from "@/components/training/NutritionReview";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";

type Props = {
  h: AccountHandle;
  intent: CraftIntent;
  selected?: CraftRef;
  remember: (ref: CraftRef) => void;
  clear: () => void;
  sending: boolean;
  setSending: (busy: boolean) => void;
};

export default function CraftActions(props: Props) {
  const here = useSyncExternalStore(onAccountGone, () => isCurrent(props.h), () => true);
  if (!here) return null;
  const { h, intent, clear } = props;
  return <CardFrame as="section" title="Local coach" titleAs="h2" size="sm">
    <div className="flex min-w-0 flex-col gap-3 text-body text-charcoal">
      {intent.action === "targets" ? <NutritionReview h={h} initiallyOpen /> :
        intent.action === "program" ? <Program h={h} intent={intent} /> :
        intent.action === "help" ? <p className="m-0">
          Try “show that lift”, “show that run” or “show that shared card”. Choose an activity, then ask
          “share that lift with @craft_viewer”. You can also ask “make a two day dumbbell program”
          or “review my targets”. These demo requests stay out of chat history.
        </p> : <Activity {...props} intent={intent} />}
      <Button variant="ghost" disabled={props.sending} onClick={clear}>Clear selection</Button>
    </div>
  </CardFrame>;
}

function Program({ h, intent }: { h: AccountHandle; intent: Extract<CraftIntent, { action: "program" }> }) {
  const [plan] = useState(() => generateProgram(intent.count, intent.equipment));
  const [before] = useState(() => readProgram(h));
  const [result, setResult] = useState("");
  if (result) return <p role="status" className="m-0">{result}</p>;
  return <>
    <p className="m-0 font-semibold">{intent.count} days · {intent.equipment}</p>
    {plan.days.map(day => <p key={day.name} className="m-0">
      <strong>{day.name}</strong><br />{day.exercises.join(" · ")}
    </p>)}
    <p className="m-0 text-caption text-muted">
      Saving replaces your strength program on this device. Your scheduled workouts and calorie targets stay the same.
    </p>
    <Button onClick={() => {
      if (!isCurrent(h)) return;
      if (JSON.stringify(readProgram(h)) !== JSON.stringify(before)) {
        setResult("Your program changed. Ask again to review a new preview.");
        return;
      }
      setResult(saveProgram(h, plan) ? "Program saved. Open Train to start a day." : "Couldn’t save this program.");
    }}>Save program</Button>
    <Button variant="tertiary" onClick={() => setResult("Program unchanged.")}>Decline</Button>
  </>;
}

function Activity({ h, intent, selected, remember, sending, setSending }: Omit<Props, "intent"> & { intent: ActivityIntent }) {
  const [picked, setPicked] = useState(selected);
  const [result, setResult] = useState<Result | null>(null);
  const [retry, setRetry] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    const ctrl = new AbortController();
    void readCraftActivity(h, intent, picked, preferredDistance(h), ctrl.signal).then(answer => {
      if (ctrl.signal.aborted || !isCurrent(h)) return;
      if ("ref" in answer) remember(answer.ref);
      setResult(answer);
    }).catch(() => {
      if (!ctrl.signal.aborted && isCurrent(h)) setResult({ state: "notice", text: "Couldn’t read that activity. Ask again when connected." });
    });
    return () => ctrl.abort();
  }, [h, intent, picked, remember]);

  if (!result) return <p role="status" className="m-0">Checking recent activities…</p>;
  if (result.state === "notice") return <p role="status" className="m-0">{result.text}</p>;
  if (result.state === "choose") return <>
    <p className="m-0 font-semibold">Which one did you mean?</p>
    {result.choices.map(ref => <div key={ref.source + ref.id} className="flex min-w-0 flex-col gap-1">
      <p className="m-0 break-words text-caption text-graphite">{ref.label}</p>
      <Button variant="tertiary" aria-label={ref.label + " · " + ref.id.slice(-6)} onClick={() => {
        setResult(null);
        setPicked(ref);
      }}>Choose · {ref.id.slice(-6)}</Button>
    </div>)}
  </>;
  if (result.state === "summary") return <>
    <p className="m-0 break-words font-semibold">{result.ref.label}</p>
    <p className="m-0">{result.detail}</p>
  </>;
  if (result.state === "card") return <>
    <CardFace shown={result.card} unit={preferredDistance(h)} />
    <Button variant="tertiary" onClick={() => { setResult(null); setPicked({ ...result.ref }); }}>Check again</Button>
  </>;

  const { share } = result;
  const confirm = async () => {
    if (busy.current || !isCurrent(h)) return;
    busy.current = true;
    setSending(true);
    try {
      const answer = await confirmShare(h, share);
      if (!isCurrent(h)) return;
      if (answer.ok) setResult({ state: "notice", text: "Shared with @" + share.preview.viewer + "." });
      else if (answer.trouble === "failed" || answer.trouble === "offline") setRetry(true);
      else setResult({ state: "notice", text: "Couldn’t confirm this share. Check your cards in Train before asking again." });
    } catch {
      if (isCurrent(h)) setRetry(true);
    } finally {
      busy.current = false;
      setSending(false);
    }
  };
  return <>
    <p className="m-0 break-words text-caption text-muted">{result.ref.label}</p>
    <p className="m-0 font-semibold">Only @{share.preview.viewer} will see this card</p>
    <CardFace shown={share.preview} unit={preferredDistance(h)} />
    {retry && <p role="status" className="m-0">Share unconfirmed. Retry the same request or check Train.</p>}
    <Button disabled={sending} onClick={() => { void confirm(); }}>{retry ? "Retry share" : "Confirm share"}</Button>
    <Button variant="tertiary" disabled={sending} onClick={() => setResult({ state: "notice",
      text: retry ? "Check Train for the outcome of the original request." : "Nothing shared." })}>{retry ? "Close" : "Decline"}</Button>
  </>;
}

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { currentAccountOrNull, onAccountGone, type AccountHandle } from "@/lib/device/account";
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react";
import { companions, looks, skins, states, type Companion, type Look } from "./companions";
import { DashFace, StateName } from "./DashFace";
import { saveAppearance, useAppearance } from "./use-appearance";

type Selection = { skin: Companion; look: Look };

const examples = {
  idle: ["What caught your eye?", "Open the post you want to ask about."],
  listen: ["I’m listening.", "Tap again to finish recording."],
  look: ["I see the bowl.", "You can ask about a photo or a label."],
  think: ["Checking your swaps…", "Comparing portions and your saved food choices."],
  search: ["Searching your chats…", "Looking for a message you saved."],
  act: ["Updating your list…", "Your change is still being saved."],
  done: ["Four items added.", "Check the confirmation in your chat."],
  unsure: ["Which bowl?", "Review the proposed change before confirming."],
  error: ["The post didn’t load.", "Try again or choose another post."],
};

export function DashPicker({ initial, onSave, onCancel }: {
  initial: Selection;
  onSave: (skin: Companion, look: Look) => boolean;
  onCancel: () => void;
}) {
  const [skin, setSkin] = useState(initial.skin);
  const [look, setLook] = useState(initial.look);
  const [detail, setDetail] = useState(false);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(false);
  const state = states[index];
  const change = (by: number) => setIndex((value) => (states.length + value + by) % states.length);
  const previous = <button type="button" aria-label="Previous expression" onClick={() => change(-1)}><ChevronLeft aria-hidden="true" /></button>;
  const next = <button type="button" aria-label="Next expression" onClick={() => change(1)}><ChevronRight aria-hidden="true" /></button>;
  if (detail) return <div className="dash-picker dash-detail" data-look={look}>
    <div className="dash-title">{companions[skin].name.toLowerCase()}<span>.</span></div>
    <div className="dash-orbit"><DashFace skin={skin} state={state} size={146} /></div>
    <div className="dash-example" aria-live="polite" aria-atomic="true">
      <StateName state={state} />
      <strong>{examples[state][0]}</strong>
      <p>{examples[state][1]}</p>
    </div>
    <button type="button" className="dash-back" onClick={() => setDetail(false)}>Back to companions</button>
    <div className="dash-steps">{previous}<span>Preview · 0{index + 1} / 09</span>{next}</div>
  </div>;
  return <div className="dash-picker" data-look={look}>
    <div className="dash-top">
      <strong>Choose your companion</strong>
      <button type="button" aria-label="Cancel" onClick={onCancel}><X size={20} aria-hidden="true" /></button>
    </div>
    <div className="dash-looks" role="group" aria-label="App look">
      {(Object.keys(looks) as Look[]).map((key) =>
        <button type="button" key={key} aria-pressed={look === key} onClick={() => setLook(key)}>{looks[key]}</button>)}
    </div>
    <div className="dash-stage">
      {previous}
      <button type="button" className="dash-orbit" aria-label="Preview expressions" onClick={() => setDetail(true)}>
        <DashFace key={skin} skin={skin} state={state} size={146} />
      </button>
      {next}
    </div>
    <div className="dash-caption" aria-live="polite" aria-atomic="true">
      <b>{companions[skin].name}</b><StateName state={state} /><span>0{index + 1} / 09</span>
    </div>
    <div className="dash-grid" role="group" aria-label="Companion">
      {skins.map((id) => <button key={id} type="button" aria-pressed={skin === id}
        onClick={() => setSkin(id)}>
        {skin === id && <Check size={14} strokeWidth={3} aria-hidden="true" />}
        <DashFace skin={id} size={48} />
        {companions[id].name}
      </button>)}
    </div>
    {failed && <p role="alert">Couldn’t save on this device. Check storage and try again.</p>}
    <button type="button" className="dash-choose" onClick={() => setFailed(!onSave(skin, look))}>
      Use {companions[skin].name}
    </button>
  </div>;
}

export default function CompanionPicker() {
  const current = useAppearance();
  const dialog = useRef<HTMLDialogElement>(null);
  const [owner, setOwner] = useState<AccountHandle | null>(null);
  const id = useId();
  useEffect(() => {
    if (!owner) return;
    dialog.current?.showModal();
    return onAccountGone(() => dialog.current?.close());
  }, [owner]);
  return <>
    <button type="button" className="dash-row" data-look={current.look}
      aria-haspopup="dialog" aria-controls={id} onClick={() => setOwner(currentAccountOrNull())}>
      <DashFace skin={current.skin} size={52} />
      <span><b>Chat companion</b><small>{companions[current.skin].name} · {looks[current.look]} · This device</small></span>
      <ChevronRight size={20} aria-hidden="true" />
    </button>
    <dialog className="dash-dialog" id={id} aria-label="Choose your companion" ref={dialog}
      onKeyDown={(event) => event.stopPropagation()} onClose={() => setOwner(null)}>
      {owner && <DashPicker initial={current} onCancel={() => dialog.current?.close()}
        onSave={(skin, look) => {
          const saved = saveAppearance(owner, skin, look);
          if (saved) dialog.current?.close();
          return saved;
        }} />}
    </dialog>
  </>;
}

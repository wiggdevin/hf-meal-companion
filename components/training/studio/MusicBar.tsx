"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { tapFeedback } from "@/components/jados/phone-motion";
import Button, { buttonClasses } from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import type { AccountHandle } from "@/lib/device/account";
import { coachRoom } from "@/lib/training/coach-room";
import type { IntervalTimerState } from "@/lib/training/device-prefs";
import { music, type MusicScene } from "@/lib/training/music";
import { MIXES, mixOf, ownMusic, readMusicPrefs, rememberMusic, type OwnMusic } from "@/lib/training/music-mixes";
import type { TrainingSession } from "@/lib/training/schema";
import { SheetDialog, Stack } from "../ui";
import { useClock } from "../useClock";

const OFF = { mix: null, state: "off" } as const;
/** What the music follows: a running interval timer first, else the lift's own rest. */
export function sceneOf(session: TrainingSession, interval: IntervalTimerState | null): MusicScene {
  if (session.status === "paused" || interval?.pausedLeftSeconds !== undefined) return { kind: "hold" };
  const endsAt = interval ? (interval.phase === "work" ? null : interval.endsAt) : session.rest?.endsAt;
  return endsAt ? { kind: "rest", endsAt: Date.parse(endsAt) } : { kind: "lift" };
}
/** One line under the lift's header: what plays, stop and start, and the way to every mix. */
export default function MusicBar({ h, session, interval = null }: { h: AccountHandle; session: TrainingSession; interval?: IntervalTimerState | null }) {
  const [player] = useState(music);
  const view = useSyncExternalStore(player.subscribe, player.snapshot, () => OFF);
  const [kept, setKept] = useState(() => readMusicPrefs(h));
  const [open, setOpen] = useState(false);
  const { id } = session; const scene = sceneOf(session, interval); const until = scene.kind === "rest" ? scene.endsAt : 0;
  // A rest that ran out stays on the session until the next set; the music is already back to full.
  const resting = useClock((now) => (until > now.getTime() ? 1 : 0)) === 1; const soft = scene.kind === "hold" || resting;
  useEffect(() => { player.back(id); return () => player.leave(id); }, [player, id]);
  useEffect(() => {
    player.scene(scene.kind === "rest" ? { kind: "rest", endsAt: until } : { kind: scene.kind });
  }, [player, scene.kind, until]);
  useEffect(() => {
    const room = coachRoom(h); const listen = () => player.duck(room.snapshot().playback.state === "playing");
    listen(); const off = room.subscribe(listen); return () => { off(); player.duck(false); };
  }, [h, player]);
  const mix = mixOf(view.mix) ?? mixOf(kept.mix) ?? MIXES[1];
  const on = view.state === "playing" || view.state === "loading";
  const choose = (mixId: string) => { tapFeedback("select"); void player.play(mixId); rememberMusic(h, { mix: mixId }); setKept((k) => ({ ...k, mix: mixId })); };
  const line = view.state === "loading" ? "Loading" : view.state === "failed" ? "Didn't play. Try again"
    : view.state === "playing" ? (scene.kind === "hold" ? "Soft, paused" : resting ? "Soft for rest" : `${mix.bpm} BPM`) : mix.feel;
  return <div className="music-bar">
    <button type="button" id="music-play" className="music-play" aria-label={on ? `Pause ${mix.name}` : `Play ${mix.name}`}
      onClick={() => { if (on) player.pause(); else choose(mix.id); }}><span className="voice-glyph" data-playing={on || undefined} aria-hidden="true" /></button>
    <label htmlFor="music-play" className="flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col justify-center"><strong className="truncate">{mix.name}</strong><span role="status" className="music-line truncate">{line}</span></label>
    {view.state === "playing" && <Beat soft={soft} bpm={mix.bpm} />}
    <button type="button" className="music-more" aria-haspopup="dialog" onClick={() => setOpen(true)}>Music</button>
    {open && <MusicSheet current={on ? view.mix : null} loading={view.state === "loading"} ready={!on && view.state !== "failed" ? mix.id : null} said={view.state === "loading" ? `Getting ${mix.name} ready` : view.state === "failed" ? `Couldn't get ${mix.name}. Check your connection, then tap it again.` : ""} own={kept.own} onChoose={choose} onPause={() => player.pause()}
      onOwn={(own) => { rememberMusic(h, { own }); setKept((k) => ({ ...k, own })); }} onClose={() => setOpen(false)} />}
  </div>;
}
const Beat = ({ soft, bpm }: { soft: boolean; bpm: number }) => <span className="music-beat" data-soft={soft || undefined} aria-hidden="true"
  ref={(el) => { el?.style.setProperty("--beat", `${60 / bpm}s`); }}><i /><i /><i /><i /></span>;

function MusicSheet({ current, loading, ready, said, own, onChoose, onPause, onOwn, onClose }: {
  current: string | null; loading: boolean; ready: string | null; said: string; own: OwnMusic | null; onChoose: (id: string) => void; onPause: () => void; onOwn: (own: OwnMusic | null) => void; onClose: () => void;
}) {
  const [link, setLink] = useState(""); const found = ownMusic(link);
  return <SheetDialog title="Music" titleId="music-title" onClose={onClose}><Stack gap={4}>
    <p className="m-0 text-body text-graphite">Mixes go soft for rest and for your coach, then build into the next set.</p>
    <p role="status" className={said ? "m-0 text-body font-semibold text-charcoal" : "sr-only"}>{said}</p>
    <ul className="music-grid">{MIXES.map((m) => <li key={m.id}><button type="button" className="music-tile" data-mix={m.id} aria-pressed={current === m.id}
      onClick={() => { if (current === m.id) onPause(); else onChoose(m.id); }}>
      <span className="music-top"><span>{`${m.bpm} BPM`}</span>{current === m.id ? <b>{loading ? "Loading" : "Playing"}</b> : ready === m.id ? <span>Up next</span> : null}</span><strong>{m.name}</strong><span>{m.feel}</span></button></li>)}</ul>
    <section className="flex flex-col gap-3"><h3 className="m-0 text-body-md font-semibold text-charcoal">Your own playlist</h3>
      {own ? <><a href={own.url} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: "secondary", size: "lg" })} onClick={onPause}>{`Open in ${own.service}`}</a>
        <Button variant="ghost" className="self-start" onClick={() => onOwn(null)}>Use another link</Button></>
        : <><Field id="own-playlist" label="Playlist link" inputMode="url" autoComplete="off" placeholder="Paste a share link" value={link}
          onChange={(e) => setLink(e.target.value)} error={link.trim() && !found ? "That isn't a link from a music app we know. Copy the share link and paste it here." : null} />
        <Button variant="secondary" size="lg" disabled={!found} onClick={() => { if (found) { onOwn(found); setLink(""); } }}>Keep this playlist</Button></>}
    </section></Stack></SheetDialog>;
}

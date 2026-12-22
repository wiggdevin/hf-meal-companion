"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { tapFeedback } from "@/components/jados/phone-motion";
import Button, { buttonClasses } from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import type { AccountHandle } from "@/lib/device/account";
import { coachRoom } from "@/lib/training/coach-room";
import { music } from "@/lib/training/music";
import { MIXES, mixOf, ownMusic, readMusicPrefs, rememberMusic, type OwnMusic } from "@/lib/training/music-mixes";
import type { TrainingSession } from "@/lib/training/schema";
import { SheetDialog, Stack } from "../ui";

const OFF = { mix: null, state: "off" } as const;
/** One line under the lift's header: what plays, stop and start, and the way to every mix. */
export default function MusicBar({ h, session }: { h: AccountHandle; session: TrainingSession }) {
  const [player] = useState(music);
  const view = useSyncExternalStore(player.subscribe, player.snapshot, () => OFF);
  const [kept, setKept] = useState(() => readMusicPrefs(h));
  const [open, setOpen] = useState(false);
  const { id, rest, status } = session; const endsAt = rest?.endsAt ?? null;
  useEffect(() => { player.back(id); return () => player.leave(id); }, [player, id]);
  useEffect(() => {
    player.scene(status === "paused" ? { kind: "hold" } : endsAt ? { kind: "rest", endsAt: Date.parse(endsAt) } : { kind: "lift" });
  }, [player, status, endsAt]);
  useEffect(() => {
    const room = coachRoom(h); const listen = () => player.duck(room.snapshot().playback.state === "playing");
    listen(); const off = room.subscribe(listen); return () => { off(); player.duck(false); };
  }, [h, player]);
  const mix = mixOf(view.mix) ?? mixOf(kept.mix) ?? MIXES[1];
  const on = view.state === "playing" || view.state === "loading";
  const choose = (mixId: string) => { tapFeedback("select"); void player.play(mixId); rememberMusic(h, { mix: mixId }); setKept((k) => ({ ...k, mix: mixId })); };
  const line = view.state === "loading" ? "Getting it ready" : view.state === "failed" ? "Couldn't play. Tap to try again"
    : view.state === "playing" ? (status === "paused" ? "Soft while you are paused" : endsAt ? "Soft while you rest" : `${mix.bpm} BPM`) : mix.feel;
  return <div className="music-bar">
    <button type="button" className="music-play" aria-label={on ? `Pause ${mix.name}` : `Play ${mix.name}`}
      onClick={() => { if (on) player.pause(); else choose(mix.id); }}><span className="voice-glyph" data-playing={on || undefined} aria-hidden="true" /></button>
    <span className="flex min-w-0 flex-1 flex-col"><strong className="truncate">{mix.name}</strong><span role="status" className="music-line truncate">{line}</span></span>
    {view.state === "playing" && <Beat soft={status === "paused" || endsAt !== null} bpm={mix.bpm} />}
    <button type="button" className="music-more" aria-haspopup="dialog" onClick={() => setOpen(true)}>Music</button>
    {open && <MusicSheet current={on ? view.mix : null} own={kept.own} onChoose={choose} onPause={() => player.pause()}
      onOwn={(own) => { rememberMusic(h, { own }); setKept((k) => ({ ...k, own })); }} onClose={() => setOpen(false)} />}
  </div>;
}
const Beat = ({ soft, bpm }: { soft: boolean; bpm: number }) => <span className="music-beat" data-soft={soft || undefined} aria-hidden="true"
  ref={(el) => { el?.style.setProperty("--beat", `${60 / bpm}s`); }}><i /><i /><i /><i /></span>;

function MusicSheet({ current, own, onChoose, onPause, onOwn, onClose }: {
  current: string | null; own: OwnMusic | null; onChoose: (id: string) => void; onPause: () => void; onOwn: (own: OwnMusic | null) => void; onClose: () => void;
}) {
  const [link, setLink] = useState(""); const found = ownMusic(link);
  return <SheetDialog title="Music" titleId="music-title" onClose={onClose}><Stack gap={4}>
    <p className="m-0 text-body text-graphite">Our mixes follow your lift. They go soft while you rest, build in the last ten seconds, and hit full when it is time to lift. They also drop when your coach talks.</p>
    <ul className="music-grid">{MIXES.map((m) => <li key={m.id}><button type="button" className="music-tile" data-mix={m.id} aria-pressed={current === m.id}
      onClick={() => { if (current === m.id) onPause(); else onChoose(m.id); }}>
      <span className="music-bpm">{`${m.bpm} BPM`}</span><strong>{m.name}</strong><span>{m.feel}</span></button></li>)}</ul>
    <section className="flex flex-col gap-3"><h3 className="m-0 text-body-md font-semibold text-charcoal">Your own playlist</h3>
      {own ? <><a href={own.url} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: "secondary", size: "lg" })} onClick={onPause}>{`Open in ${own.service}`}</a>
        <Button variant="ghost" className="self-start" onClick={() => onOwn(null)}>Use another link</Button></>
        : <><Field id="own-playlist" label="Playlist link" inputMode="url" autoComplete="off" placeholder="Paste it from Spotify, Apple Music or YouTube Music" value={link}
          onChange={(e) => setLink(e.target.value)} error={link.trim() && !found ? "That isn't a link from a music app we know. Copy the share link and paste it here." : null} />
        <Button variant="secondary" size="lg" disabled={!found} onClick={() => { if (found) { onOwn(found); setLink(""); } }}>Keep this playlist</Button></>}
    </section></Stack></SheetDialog>;
}

// JADOS mixes for the live lift, the person's own playlist link, and what this phone remembers of both.
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";

/** `loop`: seconds from one downbeat to the same downbeat again, measured on the file. */
export type Mix = { id: string; name: string; feel: string; bpm: number; loop: number };
/** What the file carries before and after its loop, so the padding an encoder adds never lands on the join. */
export const MIX_PAD = 0.12;
/** Original instrumental music. Every file loops without a gap; a new recording takes a new version in its name. */
export const MIXES: readonly Mix[] = [
  { id: "warm", name: "Warm up", feel: "Loose and bright", bpm: 124, loop: 77.4194 },
  { id: "heavy", name: "Heavy", feel: "Dark and huge", bpm: 120, loop: 72 },
  { id: "iron", name: "Iron", feel: "Gritty and stomping", bpm: 119, loop: 97.0432 },
  { id: "drive", name: "Drive", feel: "Steady, keeps you moving", bpm: 120, loop: 72 },
  { id: "sprint", name: "Sprint", feel: "Fast and lifting", bpm: 170, loop: 90.3529 },
  { id: "calm", name: "Cool down", feel: "Quiet, for stretching", bpm: 80, loop: 72 },
];
export const mixOf = (id: string | null | undefined): Mix | null => MIXES.find((m) => m.id === id) ?? null;
export const mixFile = (id: string) => `/training-music/${id}-v1.m4a`;

const SERVICES: readonly [host: RegExp, name: string][] = [
  [/^(open\.)?spotify\.(com|link)$/, "Spotify"], [/^(geo\.)?music\.apple\.com$/, "Apple Music"], [/^music\.youtube\.com$/, "YouTube Music"],
  [/^((www|m)\.)?youtube\.com$|^youtu\.be$/, "YouTube"], [/^((www|on|m)\.)?soundcloud\.com$/, "SoundCloud"], [/^((www|listen)\.)?tidal\.com$/, "TIDAL"],
  [/^music\.amazon\.(com|ca|de|fr|it|es|in|co\.uk|co\.jp|com\.au|com\.br|com\.mx)$/, "Amazon Music"], [/^((www|link)\.)?deezer\.com$/, "Deezer"], [/^((www)\.)?pandora\.(com|app\.link)$/, "Pandora"],
];
export type OwnMusic = { url: string; service: string };
/** A share link from a music app (the text around it is dropped), or null. Only links of known services are ever opened. */
export function ownMusic(pasted: string): OwnMusic | null {
  try {
    const url = new URL(/https:\/\/\S+/i.exec(pasted)?.[0] ?? "");
    const service = SERVICES.find(([host]) => host.test(url.hostname))?.[1];
    return service && url.username === "" && url.password === "" && url.port === "" && url.href.length <= 500 ? { url: url.href, service } : null;
  } catch { return null; }
}

const KEY = "training-music";
export type MusicPrefs = { mix: string | null; own: OwnMusic | null };
export function readMusicPrefs(h: AccountHandle): MusicPrefs {
  try {
    const kept = JSON.parse(readAccountItem(h, KEY) ?? "null") as { mix?: unknown; own?: unknown } | null;
    return { mix: typeof kept?.mix === "string" ? mixOf(kept.mix)?.id ?? null : null, own: typeof kept?.own === "string" ? ownMusic(kept.own) : null };
  } catch { return { mix: null, own: null }; }
}
export function rememberMusic(h: AccountHandle, patch: Partial<MusicPrefs>): void {
  if (!isCurrent(h)) return;
  const next = { ...readMusicPrefs(h), ...patch };
  writeAccountItem(h, KEY, JSON.stringify({ mix: next.mix, own: next.own?.url ?? null }));
}

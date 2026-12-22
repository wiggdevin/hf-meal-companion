// Filmed demonstrations: which movements have a looping clip and photos, and where the files live.
import manifest from "@/public/training-clips/manifest.json";
import { exerciseKey } from "@/lib/training/shared";

/** `poster` is the clip's first frame; `thumb` is a small mid-rep photo. A movement may have photos before it has a clip. */
export type MovementMedia = { clip: string | null; poster: string; thumb: string };
const MEDIA: Readonly<Record<string, { v: number; clip: boolean }>> = manifest;

const slugOf = (key: string) => key.replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Media of a movement by its exact catalog name (case and spacing aside), or null: a lookalike clip is never shown. */
export function movementMedia(name: string): MovementMedia | null {
  const slug = slugOf(exerciseKey(name));
  const entry = Object.hasOwn(MEDIA, slug) ? MEDIA[slug] : undefined;
  if (!entry) return null;
  const base = `/training-clips/${slug}-v${entry.v}`;
  return { clip: entry.clip ? `${base}.mp4` : null, poster: `${base}.jpg`, thumb: `${base}-thumb.jpg` };
}

"use client";
import { useEffect, useState } from "react";
import { ImageOff } from "lucide-react";
import { dayLabel } from "@/lib/coach/actions/copy";
import type { MealPhoto, PhotosBlockV1 } from "@/lib/coach/blocks/photos";
import { entryThumbnailUrl } from "@/lib/media/thumbnail-client";

function Photo({ photo }: { photo: MealPhoto }) {
  // undefined: still asked for. null: there is none to show.
  const [url, setUrl] = useState<string | null | undefined>(undefined), when = `${dayLabel(photo.date)}, ${photo.at}`;
  useEffect(() => {
    let live = true;
    void entryThumbnailUrl(photo.entryId).catch(() => null).then((found) => { if (live) setUrl(found); });
    return () => { live = false; };
  }, [photo.entryId]);
  return <li className="flex min-w-0 flex-col gap-1">
    <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-[16px] bg-fog" aria-busy={url === undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed Storage URL */}
      {url ? <img src={url} alt={`Photo of ${photo.title}`} loading="lazy" className="h-full w-full object-cover" onError={() => setUrl(null)} />
        : url === null ? <span className="flex flex-col items-center gap-1 p-2 text-center text-tiny text-muted"><ImageOff size={18} aria-hidden="true" />Can’t show this photo now</span> : null}
    </span>
    <span className="line-clamp-2 text-caption text-charcoal">{photo.title}</span>
    <span className="text-tiny text-muted">{when}</span>
  </li>;
}

export default function PhotosBlock({ block }: { block: PhotosBlockV1 }) {
  return <ul aria-label="Your meal photos" className="m-0 grid list-none grid-cols-2 gap-3 p-0">
    {block.photos.map((p) => <Photo key={p.entryId} photo={p} />)}
  </ul>;
}

"use client";

import { useEffect, useRef, useState } from "react";
import { resizeImage, type ResizeOptions } from "@/lib/media/resize";
import { THUMBNAIL_RESIZE } from "@/lib/capture/thumbnail";
import { shotTimeOf } from "@/lib/media/exif-time";
import type { PhotoTimes } from "@/lib/capture/shot-time";
import Button from "@/components/ui/Button";

export type PhotoMeta = { times: PhotoTimes; thumbnail: Blob | null };

export default function PhotoCapture({ label, onReady, busy = false, withThumbnail = false, resize }: {
  label: string; onReady: (photo: Blob, meta: PhotoMeta) => void; busy?: boolean; withThumbnail?: boolean;
  /** For small print, such as a long receipt. */ resize?: ResizeOptions;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const [shot, setShot] = useState<Blob | null>(null);
  const [meta, setMeta] = useState<PhotoMeta>({ times: { exif: null, picked: null }, thumbnail: null });
  const [preview, setPreview] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => { if (preview !== null) URL.revokeObjectURL(preview); }, [preview]);

  async function take(file: File) {
    setWorking(true); setFailed(false);
    const picked = Number.isFinite(file.lastModified) && file.lastModified > 0 ? new Date(file.lastModified) : new Date();
    try {
      const [resized, exif, thumbnail] = await Promise.all([
        resizeImage(file, resize), shotTimeOf(file),
        withThumbnail ? resizeImage(file, THUMBNAIL_RESIZE).catch(() => null) : Promise.resolve(null),
      ]);
      setMeta({ times: { exif, picked }, thumbnail }); setShot(resized);
      setPreview((old) => { if (old !== null) URL.revokeObjectURL(old); return URL.createObjectURL(resized); });
    } catch { setFailed(true); } finally { setWorking(false); }
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <input ref={input} type="file" accept="image/*" capture="environment" className="sr-only"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void take(f); }} />
      {shot === null ? (
        <Button variant="primary" size="lg" block status={working ? "pending" : undefined} disabled={busy} onClick={() => input.current?.click()}>{label}</Button>
      ) : <>
        {/* eslint-disable-next-line @next/next/no-img-element -- blob URL */}
        {preview !== null && <img src={preview} alt="" className="w-full rounded-[16px]" style={{ maxHeight: 240, objectFit: "cover" }} />}
        <div className="flex w-full flex-col items-center gap-2">
          <Button variant="primary" size="lg" block status={busy ? "pending" : undefined} onClick={() => onReady(shot, meta)}>Use this photo</Button>
          <Button variant="tertiary" block disabled={busy} onClick={() => { setShot(null); input.current?.click(); }}>Take another</Button>
        </div>
      </>}
      {failed && <p role="status" className="text-tiny font-normal text-graphite">That photo would not open. Try again.</p>}
    </div>
  );
}

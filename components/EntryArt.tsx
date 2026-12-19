"use client";

import Image from "next/image";
import dark from "./AfterDarkCards.module.css";

export default function EntryArt({ snack, thumb, image }: {
  snack: boolean; thumb: string | null; image: string | null;
}) {
  if (thumb) {
    return (
      <span className={dark.snackArt} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed Storage URL */}
        <img src={thumb} alt="" className="absolute inset-0 h-full w-full object-cover" />
      </span>
    );
  }
  if (!snack) return null;
  return (
    <span className={dark.snackArt} aria-hidden="true">
      {image && <Image src={image} alt="" fill sizes="56px" />}
    </span>
  );
}

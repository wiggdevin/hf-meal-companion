"use client";

import Link from "next/link";
import { buttonClasses } from "@/components/ui/Button";
import Surface from "@/components/ui/Surface";
import HfLogo from "@/components/brand/HfLogo";

/**
 * Every unmatched URL and every `notFound()` (browser walk 2026-12-08 E2E-7). Next's default page
 * set white text in dark mode over the fixed white `.harvest-ground` layer, so the screen was
 * blank, and it had no way back. This one is the crash screen's card (components/ErrorScreen.tsx)
 * in the app's own ink, with one way on: Today. A client module because `buttonClasses` is one.
 */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-8">
      <Surface className="flex flex-col gap-3 p-6">
        <HfLogo variant="monogram" tone="light" height={32} decorative />
        <h1 className="m-0 mt-3 text-heading leading-[1.05] tracking-display-md text-charcoal">
          Page not found
        </h1>
        <p className="m-0 text-caption text-graphite">
          This page does not exist. Your meals and logs are where you left them.
        </p>
        <div className="mt-2 flex flex-col gap-2">
          <Link href="/" className={buttonClasses({ variant: "primary", block: true })}>Go to Today</Link>
        </div>
      </Surface>
    </main>
  );
}

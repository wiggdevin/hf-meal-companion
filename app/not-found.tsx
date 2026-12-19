"use client";
import Link from "next/link";
import { buttonClasses } from "@/components/ui/Button";
import Surface from "@/components/ui/Surface";
import HfLogo from "@/components/brand/HfLogo";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-8">
      <Surface className="flex flex-col gap-3 p-6">
        <HfLogo variant="monogram" tone="light" height={32} decorative />
        <h1 className="m-0 mt-3 text-heading leading-[1.05] tracking-display-md text-charcoal">Page not found</h1>
        <p className="m-0 text-caption text-graphite">This page does not exist. Your meals and logs are where you left them.</p>
        <Link href="/" className={`mt-2 ${buttonClasses({ variant: "primary", block: true })}`}>Go to Today</Link>
      </Surface>
    </main>
  );
}

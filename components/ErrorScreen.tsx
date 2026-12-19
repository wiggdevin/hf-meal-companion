"use client";

import { useEffect } from "react";
import Button, { buttonClasses } from "@/components/ui/Button";
import Surface from "@/components/ui/Surface";
import HfLogo from "@/components/brand/HfLogo";
import { reportClientError } from "@/lib/client-error-reporter";
import type { ClientErrorSource } from "@/lib/client-errors";

export default function ErrorScreen({ error, onRetry, source }: {
  error: Error & { digest?: string }; onRetry: () => void; source: ClientErrorSource;
}) {
  useEffect(() => { reportClientError(error, source); }, [error, source]);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-8">
      <Surface className="flex flex-col gap-3 p-6">
        <HfLogo variant="monogram" tone="light" height={32} decorative />
        <h1 className="m-0 mt-3 text-heading leading-[1.05] tracking-display-md text-charcoal">Something went wrong</h1>
        <p className="m-0 text-caption text-graphite">
          This screen hit a problem. Your logged meals are saved. Try again, or go back to Today.
        </p>
        <div className="mt-2 flex flex-col gap-2">
          <Button variant="primary" block onClick={onRetry}>Try again</Button>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- full reload clears broken router state */}
          <a href="/" className={buttonClasses({ variant: "tertiary", block: true })}>Go to Today</a>
        </div>
      </Surface>
    </main>
  );
}

"use client";
import "./globals.css";
import ErrorScreen from "@/components/ErrorScreen";

export default function GlobalError({ error, retry, reset }: {
  error: Error & { digest?: string }; retry?: () => void; reset?: () => void;
}) {
  return (
    <html lang="en"><body className="bg-paper text-charcoal antialiased">
      <title>Something went wrong</title>
      <div className="harvest-ground" aria-hidden="true" />
      <ErrorScreen error={error} source="global-boundary" onRetry={() => (retry ?? reset)?.()} />
    </body></html>
  );
}

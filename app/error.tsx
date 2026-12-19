"use client";
import ErrorScreen from "@/components/ErrorScreen";

export default function AppError({ error, retry, reset }: {
  error: Error & { digest?: string }; retry?: () => void; reset?: () => void;
}) {
  return <ErrorScreen error={error} source="boundary" onRetry={() => (retry ?? reset)?.()} />;
}

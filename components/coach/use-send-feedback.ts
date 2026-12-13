"use client";

import { useCallback } from "react";
import { useActionFeedback } from "@/components/ui/ActionFeedback";
import { CoachError, NO_CONNECTION_COPY } from "@/lib/coach-client";
import { turnFailureMessage } from "@/lib/coach/turn-error";

export function useSendFeedback() {
  const feedback = useActionFeedback();
  const baseRun = feedback.run;
  const run = useCallback(<T,>(operation: () => Promise<T>, carried: string | null = null) => baseRun(operation, {
    kind: "commit",
    failureMessage: (error) => turnFailureMessage(
      error instanceof CoachError ? error : null,
      NO_CONNECTION_COPY,
      carried,
    ),
  }), [baseRun]);
  return { ...feedback, run };
}

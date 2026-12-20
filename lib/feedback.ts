import { z } from "zod";
export const FEEDBACK_MAX_CHARS = 2_000;
export const FEEDBACK_BODY_MAX_BYTES = 9_000;
export const FEEDBACK_DAILY_LIMIT = 10;
export const FEEDBACK_PATH = "/api/feedback";
export const FEEDBACK_LOG_PREFIX = "[feedback]";
const SCREEN = /^\/[A-Za-z0-9/_-]{0,199}$/;
const BUILD = /^[A-Za-z0-9._-]{1,64}$/;
export const FeedbackBody = z.object({
  message: z.string().trim().min(1).max(FEEDBACK_MAX_CHARS),
  screen: z.string().regex(SCREEN).nullable().optional(),
  appBuild: z.string().regex(BUILD).nullable().optional(),
}).strict();
export type FeedbackBody = z.infer<typeof FeedbackBody>;
export function feedbackScreen(pathname: string | null | undefined): string | null {
  if (typeof pathname !== "string") return null;
  const path = pathname.split(/[?#]/)[0] ?? "";
  return SCREEN.test(path) ? path : null;
}

import type { CaseCategory } from "@/lib/server/support/classify";

/** A message from Settings as a reviewer gets it. It never names the account that wrote it, and holds no address. */
export type SupportMessage = {
  id: string; text: string; at: string; kind: CaseCategory; urgent: boolean; screen: string | null;
  /** The reference of its support case. Only messages that came in with membership on have one. */
  caseRef: string | null;
  closed: { at: string; by: "you" | "reviewer" | "email" } | null;
};
export type SupportList = { items: SupportMessage[]; total: number };

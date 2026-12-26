import type { ReactNode } from "react";
import { BillingPage, BODY, Section } from "@/components/billing/BillingPage";
import Tag from "@/components/ui/Tag";

/** Text only the owner can decide. It stays visibly marked until it is replaced. */
const OwnerText = ({ children }: { children: ReactNode }) => <div className="flex flex-col items-start gap-1.5">
  <Tag tone="yellow">Placeholder: owner to write</Tag><p className={BODY}>{children}</p></div>;

/** The sentences without a mark describe what the server does today (`lib/server/billing/transition.ts`). */
export default function RefundPolicy() {
  return <BillingPage title="Refunds">
    <p className="m-0 px-1 text-caption text-muted">
      This page is not final. The marked parts are placeholders, and the owner has to replace them before memberships are sold.</p>
    <Section title="When you can get a refund">
      <OwnerText>[Who can ask for a refund, for which payments, and within how many days.]</OwnerText></Section>
    <Section title="How to ask">
      <OwnerText>[The support address, what to write, and how soon an answer comes.]</OwnerText></Section>
    <Section title="What happens to your membership">
      <p className={BODY}>After a full refund, or while a payment is disputed in full with your bank, the paid features are off.</p>
      <p className={BODY}>If you cancel, the paid features stay on until the end of the time you have paid for.</p>
      <p className={BODY}>If a renewal payment fails, they stay on for seven days, so that you can update how you pay.</p>
      <p className={BODY}>The free part of the app, and everything you have logged, stays as it is.</p></Section>
  </BillingPage>;
}

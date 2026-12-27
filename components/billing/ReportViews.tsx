import type { ReactNode } from "react";
import { BODY, Section } from "@/components/billing/BillingPage";
import LinkButton from "@/components/billing/LinkButton";

const SHOWS = [
  "Your average calories, protein, carbs and fat over 28 days, next to the 28 days before",
  "How often a day came close to your calorie target",
  "How your weeks and your weekdays compare",
  "Where your weight is heading, from your own weigh-ins",
];

/** For an account without the feature: what it is, and how to get it. */
const Locked = () => <Section title="See the pattern behind your days">
  <p className={BODY}>The advanced report reads the meals and weigh-ins you already log. It is part of the membership.</p>
  <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-body text-charcoal">{SHOWS.map((line) => <li key={line}>{line}</li>)}</ul>
  <LinkButton primary href="/pricing">See the plans</LinkButton>
  <LinkButton href="/billing/return">I have just paid</LinkButton>
  <p className="m-0 text-caption text-muted">Everything you can do in the app today stays free.</p>
</Section>;

/** What to show in place of the report, by the status that the route answered. Only 403 speaks about the membership. */
export function reportProblem(status: number): ReactNode {
  switch (status) {
    case 401: return <Section title="Sign in to see your report">
      <LinkButton primary reload href="/sign-in?next=%2Freports%2Fadvanced">Sign in</LinkButton></Section>;
    case 403: return <Locked />;
    case 404: return <Section title="The report is not available right now">
      <p className={BODY}>Nothing you have logged has changed.</p></Section>;
    default: return <Section title="We could not read your report">
      <p className={BODY}>Check your connection and try again. This says nothing about your membership.</p>
      <LinkButton primary reload href="/reports/advanced">Try again</LinkButton></Section>;
  }
}

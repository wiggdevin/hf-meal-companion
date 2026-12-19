import CardFrame from "@/components/ui/CardFrame";
import { feedbackStateProps, type ActionFeedbackPhase } from "@/components/ui/ActionFeedback";

export default function Card({ children, feedback }: { children: React.ReactNode; feedback?: ActionFeedbackPhase }) {
  const frame = <CardFrame as="section" size="md">{children}</CardFrame>;
  if (feedback === undefined) return frame;
  const s = feedbackStateProps(feedback);
  return <div className={`${s.className} rounded-3xl`} data-feedback-state={s["data-feedback-state"]} aria-busy={s["aria-busy"]}>{frame}</div>;
}

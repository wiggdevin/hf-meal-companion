import { feedbackStateProps, type ActionFeedbackPhase } from "@/components/ui/ActionFeedback";

/** The controls of one group. They glow when a change is saved. */
export default function Card({ children, feedback }: { children: React.ReactNode; feedback?: ActionFeedbackPhase }) {
  const { className, ...state } = feedbackStateProps(feedback);
  return <div className={`${feedback === undefined ? "" : className} flex flex-col gap-5 rounded-2xl`.trim()} {...state}>{children}</div>;
}

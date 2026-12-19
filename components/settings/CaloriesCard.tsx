import Stepper from "@/components/Stepper";
import { ALERT, CAPTION, CARD_TITLE } from "./settings-styles";

export default function CaloriesCard({ trainingKcal, restKcal, saving = false, trainingCaption, restCaption,
  trainingAlert, restAlert, onTrainingChange, onRestChange }: {
  trainingKcal: number; restKcal: number; saving?: boolean; trainingCaption: string | null; restCaption: string | null;
  trainingAlert: string | null; restAlert: string | null; onTrainingChange: (v: number) => void; onRestChange: (v: number) => void;
}) {
  const row = (label: string, value: number, onChange: (v: number) => void, cap: string | null, alert: string | null) => <>
    <div className="well p-3"><Stepper label={label} value={value} step={50} unit="kcal" onChange={onChange} /></div>
    {cap && <p className={`m-0 ${CAPTION}`}>{cap}</p>}
    {alert && <p className={`m-0 ${ALERT}`}>{alert}</p>}
  </>;
  return <div className="flex flex-col gap-6" role="group" aria-label="Calories">
    <div className="flex items-baseline justify-between gap-3">
      <h3 className={`m-0 ${CARD_TITLE}`}>Calories</h3>
      <span className={CAPTION} role="status" aria-live="polite">{saving ? "Saving…" : ""}</span>
    </div>
    {row("Training day", trainingKcal, onTrainingChange, trainingCaption, trainingAlert)}
    <div className="border-t border-hairline" />
    {row("Rest day", restKcal, onRestChange, restCaption, restAlert)}
  </div>;
}

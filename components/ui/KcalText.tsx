const KCAL_FIGURE = /(\d[\d,.]*)(?=\s*kcal\b)/g;

export default function KcalText({ text }: { text: string }) {
  return <>{text.split(KCAL_FIGURE).map((part, i) => i % 2 === 1
    ? <span key={i} className="kcal font-semibold tabular-nums">{part}</span> : part)}</>;
}

import type { Snapshot } from "./schema";

// Optional, low-risk experiments picked by topic. A priority badge never changes a prescription.
const topics = [
  [/caffeine/i,"Try keeping caffeine to the morning. Compare your sleep after a week."],
  [/blood pressure|cardiometabolic/i,"Bring a few days of seated blood pressure readings to your next appointment."],
  [/overeating|hunger|FTO\b/i,"Plan a filling breakfast and a snack from your allowed foods before the day gets busy."],
  [/soft tissue|tendon/i,"Use lighter warm-up sets before your first lift. Stop if you feel sharp pain."],
  [/choline|vitamin [ADE6B]/i,"Review food sources and your current supplements with a pharmacist before adding another product."],
  [/sleep|circadian/i,"Try a consistent wake time for a week and compare how rested you feel."],
] as const;

export function habitIdeas(s:Snapshot) {
  return topics.flatMap(([pattern,habit])=>{
    const hit=s.records.find(x=>x.status!=="disputed"&&pattern.test(x.title)&&
      !/no data|no result|not yet answered|low priority/i.test(x.finding));
    return hit?[{title:hit.title,habit}]:[];
  });
}

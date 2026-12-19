import { universePolicyEvidence, type UniverseItem } from "@/lib/foods/universe/derive";
import { plateFoodEvidence, type PlateFoodEvidence } from "@/lib/policy/plate-rules";

export function universePlateEvidence(item: UniverseItem): PlateFoodEvidence {
  const evidence = universePolicyEvidence(item);
  return plateFoodEvidence({
    foodName: evidence.foodName, wholeFoodName: evidence.wholeFoodName, dairyEvidence: evidence.allergenEvidence?.dairy,
  });
}

export const ownPlateEvidence = (name: string): PlateFoodEvidence =>
  plateFoodEvidence({ foodName: name, wholeFoodName: name });

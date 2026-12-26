/** What the server says about the average cost of a list. */
import { estimateList, isFood, type AverageLine, type AveragePrices } from "@/lib/shopping/average/estimate";
import { stateName } from "@/lib/shopping/average/states";
import type { AverageAnswer } from "@/lib/shopping/average/client";
import raw from "@/lib/shopping/average/prices.json";

const PRICES: AveragePrices = raw;
export function averageAnswer(lines: readonly AverageLine[], state: string | null, prices: AveragePrices = PRICES): AverageAnswer {
  const level = state ? prices.states[state] ?? null : null, { total, priced, unpriced, single, monthly, produce } = estimateList(lines, prices, level);
  return { total: Math.round(total), priced: priced.length, foods: lines.filter((line) => isFood(line.name)).length, unpriced, single, state: level === null ? null : stateName(state),
    month: monthly ? prices.month : null, produceYear: produce ? prices.produceYear : null, levelYear: level === null ? null : prices.levelYear, readOn: prices.readOn };
}

import type { DayType, SlotId } from "./types";
export const SLOT_ORDER: Record<DayType, SlotId[]> = {
  "training-10": ["coffee", "pouches-pre", "meal-1", "meal-2", "meal-3"],
  "training-7-fasted": ["coffee", "post-refuel", "meal-1", "meal-2", "meal-3"],
  rest: ["coffee", "meal-1", "meal-2", "meal-3", "hot-chocolate"],
};
export const BASE_SLOT_TIMES: Record<DayType, Partial<Record<SlotId, string>>> = {
  "training-10": {
    coffee: "08:00",
    "pouches-pre": "08:30",
    "meal-1": "11:30",
    "meal-2": "15:00",
    "meal-3": "19:00",
  },
  "training-7-fasted": {
    coffee: "06:15",
    "post-refuel": "08:15",
    "meal-1": "11:00",
    "meal-2": "15:00",
    "meal-3": "19:00",
  },
  rest: {
    coffee: "08:00",
    "meal-1": "11:00",
    "meal-2": "15:00",
    "meal-3": "19:00",
    "hot-chocolate": "20:00", // ASSUMPTION — see comment above
  },
};

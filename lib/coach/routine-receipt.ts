import type {Snapshot} from "@/lib/health-week/schema";
import type {Item} from "@/lib/health-week/supplements";
import type {DayType} from "@/lib/types";
export type FoodDay={date:string;previous:DayType|null;written:DayType|null};
export type Fields=Pick<Item,"date"|"status"|"taken"|"pickup">;
export type Before={type:"item";name:string;before:Fields;after:Fields}
  |{type:"temporary";before:Snapshot["temporary"];after:Snapshot["temporary"]}
  |{type:"mode";before:Snapshot["adjustment"];after:Snapshot["adjustment"]}
  |{type:"edit";depth:number;after:NonNullable<Snapshot["workoutEdits"]>[number]};
export type RoutineUndo={kind:"routine_change";change:Before;food:FoodDay[]};

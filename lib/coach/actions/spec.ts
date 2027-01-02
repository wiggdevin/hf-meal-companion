// Action spec contract shared by pure specs, schema builders, and client apply bindings.
import type { z } from "zod";
import type { AlreadyDone, ApplyContext, ApplyResult, UndoOutcome, UndoWriteContext } from "@/lib/coach/apply-shared";
import type { FoodHit } from "@/lib/coach/executors";
import type { IntentArgInput, IntentArgOutput } from "@/lib/coach/intent-args";
import type { TrainingPlan } from "@/lib/coach/training-plan";
import type { Workout } from "@/lib/health/workouts";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import type { SlotId } from "@/lib/types";
import type { GroundedActionItem } from "@/lib/coach/actions/fields";
import type { Reminder } from "@/lib/reminders/types";
import type { NamedWireKey } from "@/lib/coach/actions/wire-fields";

export type SpecTypes = {
  kind: string; input: { kind: string }; loose?: { kind: string };
  action: { kind: string; actionId: string; flagged: string[] }; token: { kind: string }; intentArgs?: object;
};
type Loose<D extends SpecTypes> = D["loose"] extends object ? D["loose"] : D["input"];

/** `fixed` is why the amounts cannot be corrected: how it was logged, or the name of a food that cannot be saved again. */
export type LoggedFoods = { title: string; fixed?: "logged_by" | { food: string }; foods: { itemId: string; name: string; grams: number }[] };
/** A planned meal, for its Eaten mark. `plate` is the open meal that Today showed when they wrote, `none` that it is skipped or showed none. */
export type PlannedMeal = { eaten: boolean; none?: true; logged: string[]; plate?: { title: string; kcal: number; clear: boolean; recipe?: true } };
/** A line of today's shopping list. `manual`: they added it themselves, so it can go or get another name. */
export type ShopLine = { id: string; name: string; manual: boolean; checked: boolean };
/** A food that they have at home, as the Shop page keeps it. */
export type KitchenRow = { id: string; name: string };
export type GroundActionPorts = {
  routine?: {schedule?:{date:string;name?:string;kind:string}[];adjustment?:string;supplements?:{name:string;status:string;pickup?:boolean;checked?:boolean;taken?:string[]}[]};
  searchFoods: (userId: string, query: string, limit: number) => Promise<FoodHit[]>;
  newActionId: () => string;
  knownEntries?: (userId: string) => Promise<Map<string, string>>;
  /** Their reminders by id, when the talk is about reminders. */ knownReminders?: ReadonlyMap<string, Reminder>;
  sameNameRefIds?: (userId: string, catalogName: string) => Promise<string[]>;
  /** The training plan of the phone, when it sent one, and the person's own date. */
  training?: { plan?: TrainingPlan; today: string };
  /** The moment of the message, where the person is. */
  clock?: { now: Date; tz: string };
  /** The foods of a logged meal as the server has them. Null when it does not have the meal yet. */
  loggedFoods?: (userId: string, entryId: string) => Promise<LoggedFoods | null>;
  /** The shopping list of today as the Shop page shows it. Null when there is none. */
  shopLines?: (userId: string) => Promise<{ periodId: string; lines: ShopLine[] } | null>;
  /** The kitchen, and how the server reads what they say that they have. Null when Shopping is off for the account. */
  kitchen?: (userId: string, typed: readonly string[]) => Promise<{ rows: KitchenRow[]; foods: { typed: string[]; name: string; grams: number | null }[]; refused: string[] } | null>;
  /** Null when the day could not be read. */
  plannedMeal?: (userId: string, date: string, slot: SlotId) => Promise<PlannedMeal | null>;
  /** The workouts that began on this date, typed in or measured. */
  workoutsOn?: (userId: string, date: string) => Promise<Workout[]>;
};
export type GroundKit = {
  userId: string; profile: ConstraintProfile; ports: GroundActionPorts;
  knownEntries: () => Promise<Map<string, string>> | null;
  /** When the workouts were that this answer logs. */
  workouts?: Pick<Workout, "start" | "end">[];
  /** All that this answer asks for. */
  asked?: readonly { kind: string }[];
};
export type GroundOutcome<A> = { clarifications: string[]; action?: (actionId: string) => A };

export interface WireSpec {
  named: readonly NamedWireKey[];
  numbers?: readonly string[]; numbersRest?: { field: string; max: number };
  strings?: readonly string[]; stringsRest?: { field: string; max: number };
  fields?: Readonly<Record<string, z.ZodType>>;
  docLabel?: string; numbersDoc?: string; stringsDoc?: string; keepNull?: readonly string[];
  candidate?(candidate: Record<string, unknown>, cleaned: Record<string, unknown>): Record<string, unknown> | null;
}

/** `detail` is what a person reads before they tap Confirm. After it, the name is enough. */
export type CardLine = { name: string; detail?: string; grams: number | null };

// Method syntax keeps parameters bivariant so concrete specs assign cleanly to ActionSpec<SpecTypes>.
export interface CardPart<A> {
  title(action: A): string; pending?(action: A): string;
  lines?(action: A): CardLine[]; macroItems?(action: A): GroundedActionItem[];
}

export interface ActionSpec<D extends SpecTypes> {
  kind: D["kind"]; input: z.ZodType<D["input"]>; normalizeInput?(value: Record<string, unknown>): unknown;
  wire: WireSpec; replay: z.ZodType; normalizeReplay?(value: Record<string, unknown>): unknown;
  ground(input: Loose<D>, kit: GroundKit): Promise<GroundOutcome<D["action"]>>;
  expand?(action: D["action"]): { action: D["action"] } | { clarification: string };
  history(action: D["action"]): string;
  intent?: { extract(input: IntentArgInput): IntentArgOutput<NonNullable<D["intentArgs"]>> };
  fastPath?: { candidate(args: NonNullable<D["intentArgs"]>, today: string): unknown; reply(action: D["action"]): string };
  card: CardPart<D["action"]>;
}

export interface ApplyBinding<D extends SpecTypes> {
  apply(action: D["action"], ctx: ApplyContext): Promise<ApplyResult | AlreadyDone>;
  undo(token: D["token"], ctx?: UndoWriteContext): Promise<UndoOutcome>;
}
export type TypesOf<S> = S extends ActionSpec<infer D> ? D : never;

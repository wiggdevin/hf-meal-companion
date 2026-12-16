import type { ReactNode } from "react";
import type { ShoppingLinePatch } from "@/components/ShoppingLineCard";
import type { ShoppingPreviewData } from "@/components/ShoppingPreview";
import type { PurchaseWindowPatch } from "@/components/ShoppingPurchaseWindowCard";
import type { Aisle } from "@/lib/foods/aisle";
import type { RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import type { ShoppingDraft, ShoppingPreviewInput } from "@/lib/shopping/contracts";
import type { PriceBookState, QuoteInput } from "@/lib/shopping/price-book-client";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { StoreOp } from "@/lib/shopping/stores-client";
import type {
  PantryItem, PriceMode, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow,
} from "@/lib/shopping/types";

/** Phase 20 1a + Blueprint Track 2 extras (ShoppingRoot fills it; older callers omit it). */
export type ShoppingExtras = {
  prices: PriceBookState;
  overrides: ReadonlyMap<string, Aisle>;
  /** Whether the server read the whole list (D6). */
  readComplete: boolean;
  moveSection: (name: string, section: Aisle | null) => Promise<void>;
  recordQuote: (input: QuoteInput) => Promise<PriceBookQuote>;
  removeQuote: (id: string) => Promise<void>;
  setCurrency: (currency: string) => Promise<void>;
  /** Sets the list's price strategy (`save_money` | `balanced` | `premium`). */
  setPriceMode?: (mode: PriceMode) => Promise<void>;
  /** Sets or clears the list's weekly budget target (`period.budgetAmount`). */
  setBudget?: (amount: number | null) => Promise<void>;
  /** Reads the price book again after a failed read. */
  retryPrices?: () => void;
  /** The account's saved stores, in name order. */
  stores: readonly SavedStore[];
  editStore: (op: StoreOp) => Promise<SavedStore>;
};

export type ShoppingViewActions = {
  preview: (input: ShoppingPreviewInput) => Promise<ShoppingPreviewData>;
  patchLine: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<ShoppingLine | void>;
  setStoreForLines?: (lines: ShoppingLine[], placeId: string) => Promise<readonly ShoppingLine[]>;
  patchWindow?: (window: ShoppingPurchaseWindow, patch: PurchaseWindowPatch) => Promise<void>;
  confirmPantry: (line: ShoppingLine, grams: number) => Promise<void>;
  addItems: (names: string[]) => Promise<void>;
  removeLine: (line: ShoppingLine) => Promise<void>;
  removeLines?: (lines: ShoppingLine[]) => Promise<readonly ShoppingLine[]>;
  removePantry?: (item: PantryItem) => Promise<void>;
  reconfirmPantry?: (item: PantryItem) => Promise<void>;
  updatePantry?: (item: PantryItem, grams: number | null) => Promise<void>;
  refresh: () => Promise<void>;
};

/** Blueprint §3.2: List | Plan | Pantry | Stores (Budget is Card 2 on List + BudgetSheet). */
export type ShopTab = "list" | "plan" | "pantry" | "stores";

export type ShoppingViewProps = {
  period: ShoppingPeriod | null;
  lines: ShoppingLine[];
  pantry?: PantryItem[];
  initialDraft: ShoppingDraft;
  purchaseWindows?: ShoppingPurchaseWindow[];
  actions: ShoppingViewActions;
  invalidateRevision?: number;
  onDraftChange?: (draft: ShoppingDraft) => void;
  storeNotes?: string;
  onStoreNotesChange?: (value: string) => void;
  switcher?: ReactNode;
  heading?: boolean;
  buildSlot?: ReactNode;
  emptyList?: ReactNode;
  planNotice?: ReactNode;
  onPantryPhoto?: (items: PantryItem[]) => void;
  extras?: ShoppingExtras;
  recipeSearch?: RecipeCatalogReader;
};

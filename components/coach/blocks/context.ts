import type { BarcodeDraftEdits } from "@/components/coach/editors/BarcodeDraftEditor";
import type { CaptureDraftEdits } from "@/components/coach/editors/CaptureDraftEditor";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachMessageView } from "@/lib/coach/message-view";
import type { Provenance } from "@/lib/types";
import type { FoodSearchBlockV1, LogDraftBlockV1 } from "@/lib/coach/ui-blocks";
export type FoodBlockRef = Pick<FoodSearchBlockV1["results"][number], "foodRefId" | "revisionId" | "name" | "blocked">;
export type LogDraftCommit = { entryIds: string[]; summary: string; saved?: string };
export type LogDraftBlockContext = {
  tz: string; messageCreatedAt?: string;
  onBlockStatus: (blockId: string, status: LogDraftBlockV1["status"], entryIds?: string[]) => void | Promise<void>;
  onSearchManually: (block: LogDraftBlockV1) => void;
  rerunAsLabel: (block: LogDraftBlockV1) => void; rerunAsLabelUsed?: boolean;
  photoUrl?: (block: LogDraftBlockV1) => string | null | undefined;
  commitBarcode?: (block: LogDraftBlockV1, edits: BarcodeDraftEdits) => Promise<LogDraftCommit>;
  commitCapture?: (block: LogDraftBlockV1, edits: CaptureDraftEdits) => Promise<LogDraftCommit>;
  deleteEntry?: (localDate: string, entryId: string) => Promise<void>;
};
export type CoachBlockContext = LogDraftBlockContext & {
  sendText: (text: string) => boolean | void; logFood: (ref: FoodBlockRef) => void | Promise<string | undefined | void>;
  markEats: (ref: FoodBlockRef) => void | Promise<void>; markAvoid: (ref: FoodBlockRef) => void | Promise<void>;
  applyAction: (action: CoachAction) => void; message?: Pick<CoachMessageView, "id" | "composed">;
  isLatestAssistant: boolean; provenance?: Provenance;
};

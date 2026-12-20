/** Bounded photo/label/barcode turn entry bypassing text-turn setup and `finish()`. */
import type { CoachTurnRequest, CoachTurnResponse } from "@/lib/coach/types";
import { HttpError } from "@/lib/server/auth";
import { reserveTurn } from "@/lib/server/coach";
import { runAttachmentTurn } from "@/lib/server/coach-attachments";
import { beforeDeadline, LATE, TIMEOUT_MESSAGE } from "@/lib/server/coach-turn/deadline";
import type { Turn } from "@/lib/server/coach-turn/types";

export async function runAttachment(turn: Turn, attachment: NonNullable<CoachTurnRequest["attachment"]>): Promise<CoachTurnResponse> {
  const answered = await beforeDeadline(() => runAttachmentTurn(turn.client, turn.admin, turn.userId,
    { ...turn.req, attachment }, { now: turn.now, newId: turn.newId, reserve: () => reserveTurn(turn.userId),
      ...turn.deps.attachment, saveBy: turn.saveDeadlineAt }), turn.saveDeadlineAt);
  if (answered === LATE) throw new HttpError(503, "timeout", TIMEOUT_MESSAGE);
  return answered;
}

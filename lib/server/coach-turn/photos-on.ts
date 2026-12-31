/** Does this chat take a photo of a meal? Only the chat with the plus button sends `showsMemory`, and a meal card's chat takes no attachment. */
import { isMethodEnabled } from "@/lib/capture/flags";
import type { OpenTurn } from "@/lib/server/coach-turn/types";

export const takesPhotos = ({ req, deps }: Pick<OpenTurn, "req" | "deps">): boolean =>
  !deps.connected && req.showsMemory === true && !req.surface && req.scope?.kind !== "component" && isMethodEnabled("photo", process.env.CAPTURE_METHODS ?? "");

"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import { DockIntentReceiver, DockScanReceiver } from "@/components/coach/attachments/dock-handoff";
import CoachShell, { type CoachShellProps } from "@/components/coach/CoachShell";
import ComposerChips, { extractReplyChips, type ComposerChip } from "@/components/coach/ComposerChips";
import HistorySourceCards from "@/components/coach/HistorySourceCards";
import TasteChipsCard from "@/components/coach/TasteChipsCard";
import type { CoachShellControls } from "@/components/coach/attachments/useAttachmentTurn";
import { renderBlock } from "@/components/coach/blocks";
import {
  type CoachBlockContext, type FoodBlockRef, type LogDraftBlockContext,
} from "@/components/coach/blocks/context";
import { getFoodDetail, searchFoods, toCachedRevision } from "@/lib/catalog-client";
import { favorRefusedLine } from "@/lib/coach/actions/confirm";
import type { CaptureAttachment, CoachAttachment } from "@/lib/coach/attachments";
import { FavorNeedsConfirm, nameOnAvoid } from "@/lib/coach/avoid-now";
import { stampRefusal } from "@/lib/coach/plan-food-recheck";
import { isProgramBuilderIntent } from "@/lib/coach/program-intent";
import type { CoachMessageView } from "@/lib/coach/message-view";
import { readHistoryEvidence } from "@/lib/coach-client";
import { getRevision, type CachedRevision } from "@/lib/db/catalog-cache";
import { currentPrefStatus, isLatestFoodMembershipIntent, reserveFoodMembershipIntent,
  setFoodMembership } from "@/lib/foods/prefs-client";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { normalizeFoodName } from "@/lib/foods/normalize";
import { commitLogEntry } from "@/lib/log-commit-client";
import { buildCommitRequest } from "@/lib/log-client";
import { catalogCard } from "@/lib/log/catalog-card";
import { savedFrom } from "@/lib/log/outcome";
import { NUTRITION_UNCHECKED_COPY, commitNutritionUnchecked } from "@/lib/nutrition-display";
import { accountHandle, assertCurrent } from "@/lib/device/account";
import { getFoods, setFoodStatus } from "@/lib/store";
import Notice from "@/components/ui/Notice";

type Props = Omit<CoachShellProps, "toolbar" | "renderExtras"> & {
  onOpenConversation?: (threadId: string) => void;
  programSlot?: ReactNode;
  onOpenProgramBuilder?: () => void;
};

type DockedChipsState = {
  hasMessages: boolean;
  replyMessageId: string | null;
  chips: ComposerChip[];
};

const EMPTY_DOCKED: DockedChipsState = { hasMessages: false, replyMessageId: null, chips: [] };

async function revisionFor(ref: FoodBlockRef): Promise<CachedRevision> {
  const revisionId = Number(ref.revisionId);
  if (!Number.isSafeInteger(revisionId) || revisionId < 1) {
    throw new Error("That food is no longer available.");
  }
  const cached = await getRevision(revisionId);
  if (cached) return cached;
  const result = await searchFoods(ref.name, { limit: 8 });
  const hit = result.kind === "online"
    ? result.hits.find((candidate) => candidate.revisionId === revisionId) : undefined;
  if (!hit) throw new Error("Open Foods to refresh that serving, then try again.");
  const detail = await getFoodDetail(hit.catalogFoodId, { revisionId });
  if (detail.kind === "ok") return toCachedRevision(detail.detail);
  if (detail.kind === "cached") return detail.revision;
  throw new Error("That serving could not be loaded. Try again.");
}

/** Logs one serving; answers the one line the block shows beside its row when the save needs a word
 *  more ("Saved. Nutrition not fully checked."), otherwise nothing. */
async function logFood(ref: FoodBlockRef, tz: string): Promise<string | undefined> {
  const h = accountHandle();
  const revision = await revisionFor(ref);
  assertCurrent(h);
  const portions = revision.portions
    .filter((candidate) => Number.isFinite(candidate.gramWeight) && candidate.gramWeight > 0);
  const portion = portions.find((candidate) => candidate.isDefault) ?? portions[0] ?? null;
  const grams = portion?.gramWeight ?? 100;
  const at = new Date();
  const entryId = crypto.randomUUID();
  const itemId = crypto.randomUUID();
  const entry = catalogCard({
    revision, entryId, itemId, foodRefId: ref.foodRefId, grams, qty: 1, portion, at,
    flags: ref.blocked ? ["off-plan"] : undefined,
  });
  const request = buildCommitRequest({
    entryId, eatenAt: at, tz, slot: "snack",
    items: [{ id: itemId, foodRefId: ref.foodRefId, revision, grams, qty: 1,
      unit: portion ? "portion" : "g", portionId: portion?.id ?? null }],
  });
  const result = await commitLogEntry(request, {
    optimistic: { date: request.local_date, entry }, timingPath: "search-log", account: h,
  });
  const saved = savedFrom(result);
  if (!saved.ok) throw new Error(saved.message);
  return commitNutritionUnchecked(result) ? NUTRITION_UNCHECKED_COPY : undefined;
}

/** `rules`: the stamp of the answer the card came with; only Favored needs it. */
export async function markFood(ref: FoodBlockRef, status: "eats" | "avoid", rules?: RulesStamp): Promise<void> {
  const normalized = normalizeFoodName(ref.name);
  const local = Object.values(getFoods())
    .find((food) => normalizeFoodName(food.name) === normalized);
  const h = accountHandle();
  const intent = reserveFoodMembershipIntent(ref.name, h);
  const previous = await currentPrefStatus(ref.foodRefId, h);
  assertCurrent(h);
  if (!isLatestFoodMembershipIntent(intent)) return;
  if (status === "eats") {
    const stale = rules ? await stampRefusal(h, rules) : null;
    if (stale) throw new Error(stale);
    if (!isLatestFoodMembershipIntent(intent)) return;
    if (previous?.status === "avoid" || nameOnAvoid(h, ref.name)) throw new FavorNeedsConfirm(ref.name);
    if (ref.blocked) throw new Error(favorRefusedLine(ref.name));
  }
  const note = previous?.note ?? local?.note ?? null;
  await setFoodMembership(ref.name, status, { note: null, account: h, intent });
  assertCurrent(h);
  if (!isLatestFoodMembershipIntent(intent)) return;
  if (local) setFoodStatus(local.id, status, note ?? undefined);
}

function captureBefore(
  message: CoachMessageView, messages: readonly CoachMessageView[],
): CaptureAttachment | undefined {
  return messages.find((candidate) => candidate.role === "user" && candidate.seq === message.seq - 1)
    ?.attachments?.find((attachment): attachment is CaptureAttachment =>
      attachment.kind === "capture" && attachment.method === "photo");
}

function labelPostedAfter(message: CoachMessageView, messages: readonly CoachMessageView[], mediaPath: string) {
  return messages.some((candidate) => candidate.role === "user" && candidate.seq > message.seq
    && candidate.attachments?.some((attachment) => attachment.kind === "capture"
      && attachment.method === "label" && attachment.mediaPath === mediaPath));
}

function sameChips(a: readonly ComposerChip[], b: readonly ComposerChip[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].id !== b[i].id || a[i].label !== b[i].label || a[i].prompt !== b[i].prompt) return false;
  }
  return true;
}

function DockChipsSync({
  lastMessage,
  onSync,
}: {
  lastMessage: CoachMessageView | undefined;
  onSync: React.Dispatch<React.SetStateAction<DockedChipsState>>;
}) {
  const id = lastMessage?.id ?? null;
  const role = lastMessage?.role ?? null;
  const chips = role === "assistant" ? extractReplyChips(lastMessage?.blocks) : [];
  const signature = `${id ?? ""}:${role ?? ""}:${chips.map((c) => `${c.id}=${c.label}`).join("|")}`;
  useEffect(() => {
    const next: DockedChipsState = !id
      ? EMPTY_DOCKED
      : { hasMessages: true, replyMessageId: role === "assistant" ? id : null, chips };
    onSync((prev) =>
      prev.hasMessages === next.hasMessages
      && prev.replyMessageId === next.replyMessageId
      && sameChips(prev.chips, next.chips)
        ? prev
        : next,
    );
    // `signature` captures id, role, and extracted chips without looping on fresh array refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, onSync]);
  return null;
}

export function CoachMessageExtras({
  message, messages, tz, rules, onAttachment, onSearchManually, onBlockStatus,
  sendText, applyAction, commitBarcode, commitCapture, deleteEntry, onOpenConversation,
  dockReplyChips = false,
}: {
  message: CoachMessageView;
  messages: readonly CoachMessageView[];
  tz: string;
  /** This message's rules stamp; a food search alone, or a card reopened from history, has none. */
  rules?: RulesStamp;
  onAttachment: (attachment: CoachAttachment, optimisticText: string) => void | Promise<boolean>;
  onSearchManually: () => void;
  sendText?: CoachBlockContext["sendText"];
  /** The shell's action ledger; without one (a bare render) a block's tap queues nothing. */
  applyAction?: CoachBlockContext["applyAction"];
  onBlockStatus: LogDraftBlockContext["onBlockStatus"];
  commitBarcode?: LogDraftBlockContext["commitBarcode"];
  commitCapture?: LogDraftBlockContext["commitCapture"];
  deleteEntry?: LogDraftBlockContext["deleteEntry"];
  onOpenConversation?: (threadId: string) => void;
  /** When true, latest reply's quick_replies/next_action_chip float into ComposerChips above composer. */
  dockReplyChips?: boolean;
}) {
  const [rerunBlockIds, setRerunBlockIds] = useState(() => new Set<string>());
  const [rerunErrors, setRerunErrors] = useState<Record<string, string>>({});
  const isLatestAssistant = message.role === "assistant" && messages[messages.length - 1]?.id === message.id;
  const visibleBlocks = dockReplyChips && isLatestAssistant
    ? message.blocks?.filter((b) => b.kind !== "quick_replies" && b.kind !== "next_action_chip")
    : message.blocks;
  if (!visibleBlocks?.length && !message.historySources?.length && !message.tasteChips) return null;
  return <div className="flex flex-col gap-3" data-coach-blocks="true">
    {message.historySources?.length ? <HistorySourceCards sources={message.historySources}
      readEvidence={readHistoryEvidence} onOpenConversation={onOpenConversation} /> : null}
    {message.tasteChips && <TasteChipsCard card={message.tasteChips} messageId={message.id} />}
    {visibleBlocks?.map((block) => {
      const attachment = captureBefore(message, messages);
      const rerunUsed = block.kind === "log_draft" && (block.method === "label"
        || rerunBlockIds.has(block.id)
        || (attachment ? labelPostedAfter(message, messages, attachment.mediaPath) : false));
      return <Fragment key={block.id}>
        {renderBlock(block, {
          tz, messageCreatedAt: message.createdAt, onBlockStatus, onSearchManually, commitBarcode,
          commitCapture, deleteEntry,
          sendText: sendText ?? (() => {}), logFood: (ref) => logFood(ref, tz),
          markEats: (ref) => markFood(ref, "eats", rules),
          markAvoid: (ref) => markFood(ref, "avoid"),
          applyAction: applyAction ?? (() => {}),
          provenance: message.provenance, message,
          isLatestAssistant,
          rerunAsLabelUsed: rerunUsed,
          rerunAsLabel: () => {
            const photo = captureBefore(message, messages);
            if (!photo) {
              setRerunErrors((current) => ({ ...current,
                [block.id]: "Can’t rerun — take the photo again" }));
              return;
            }
            setRerunErrors((current) => {
              const { [block.id]: _removed, ...rest } = current;
              return rest;
            });
            setRerunBlockIds((current) => new Set(current).add(block.id));
            const posted = onAttachment({ ...photo, method: "label" }, "Sent a label photo");
            if (posted instanceof Promise) void posted.then((ok) => {
              if (!ok) setRerunBlockIds((current) => {
                const next = new Set(current); next.delete(block.id); return next;
              });
            });
          },
        })}
        {rerunErrors[block.id] && <Notice tone="error" title={rerunErrors[block.id]} />}
      </Fragment>;
    })}
  </div>;
}

/** Compatibility wrapper that wires chat-first controls into the shell's stable slots. */
export default function CoachChat({ programSlot, onOpenProgramBuilder, ...props }: Props) {
  const capabilities = useCapabilities();
  const consumedScanQuery = useRef(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanUnavailable, setScanUnavailable] = useState(false);
  const [docked, setDocked] = useState<DockedChipsState>(EMPTY_DOCKED);
  const [tz] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");

  useEffect(() => {
    if (consumedScanQuery.current) return;
    consumedScanQuery.current = true;
    const url = new URL(window.location.href);
    if (url.searchParams.get("open") !== "scan") return;
    if (capabilities.scan) queueMicrotask(() => setScanOpen(true));
    else queueMicrotask(() => setScanUnavailable(true));
    url.searchParams.delete("open");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [capabilities.scan]);

  const toolbar = (controls: CoachShellControls) => <>
    {programSlot}
    <ComposerChips
      isEmpty={!docked.hasMessages}
      replyMessageId={docked.replyMessageId}
      replyChips={docked.chips}
      disabled={controls.disabled}
      onBuildProgram={onOpenProgramBuilder}
      onSend={(text) => {
        if (isProgramBuilderIntent(text)) onOpenProgramBuilder?.();
        controls.sendText(text);
      }}
    />
    {scanUnavailable && <Notice tone="attention" title="Scanning isn't available yet"
      onDismiss={() => setScanUnavailable(false)}>
      Search for the food by name instead.
    </Notice>}
    <DockIntentReceiver ready={!controls.disabled} onAttachment={controls.sendAttachment}
      scanEnabled={capabilities.scan && !controls.scanDisabled} />
    {capabilities.scan && <DockScanReceiver open={scanOpen} onClose={() => setScanOpen(false)}
      onAttachment={controls.sendAttachment}
      onSearchManually={(description) => controls.sendText(`Log ${description}`)} />}
  </>;

  return <CoachShell {...props} toolbar={toolbar}
    renderExtras={(message, controls, messages, applyAction, sendText, rules) => {
      const last = messages[messages.length - 1] as CoachMessageView | undefined;
      return <>
        {last?.id === message.id && <DockChipsSync lastMessage={last} onSync={setDocked} />}
        <CoachMessageExtras
          message={message as CoachMessageView} messages={messages as CoachMessageView[]} tz={tz} rules={rules}
          onAttachment={controls.sendAttachment} onBlockStatus={controls.onBlockStatus}
          sendText={(text) => {
            if (isProgramBuilderIntent(text)) onOpenProgramBuilder?.();
            return sendText(text);
          }}
          applyAction={applyAction}
          onOpenConversation={props.onOpenConversation}
          dockReplyChips
          onSearchManually={() => controls.sendText("Help me find another food match")}
        />
      </>;
    }} />;
}

export {
  CoachComposedCards, CoachErrorNotice, nextPendingAction, threadRestoreFailure,
} from "@/components/coach/CoachShell";
export {
  COMPOSER_OFFLINE_COPY, initialChatState, localDate, nextChatState,
  type ChatAction, type ChatEvent, type ChatMessage, type ChatState,
} from "@/lib/coach/chat-state";

"use client";

import { motion, type MotionValue } from "motion/react";
import { Camera, ImagePlus, MessageCircle, Weight, type LucideIcon } from "lucide-react";
import { INSTANT, PRESS } from "@/components/dock/dock-motion";
import styles from "@/components/TabBar.module.css";
import UnreadDot from "@/components/ui/UnreadDot";
import { UNREAD_SUFFIX } from "@/components/coach/unread-threads";

export type AssistantTileKey = "camera" | "upload" | "weigh-in" | "chat";
type Tile = { key: AssistantTileKey; label: string; name: string; icon: LucideIcon };

const TILES: Tile[] = [
  { key: "camera", label: "Camera", name: "Take a photo", icon: Camera },
  { key: "upload", label: "Upload", name: "Upload a photo", icon: ImagePlus },
  { key: "weigh-in", label: "Weigh in", name: "Weigh in", icon: Weight },
  { key: "chat", label: "Chat", name: "Open chat", icon: MessageCircle },
];

export default function AssistantTray({
  id, tray, coachEnabled, photoEnabled, disabled, unread, live, reduce,
  opacity, y, bottom, onPick, onWeighIn, onChat,
}: {
  id: string;
  tray: boolean;
  coachEnabled: boolean;
  photoEnabled: boolean;
  disabled: boolean;
  unread: boolean;
  live: boolean;
  reduce: boolean;
  opacity: MotionValue<number>;
  y: MotionValue<number>;
  bottom: MotionValue<number>;
  onPick: (tile: "camera" | "upload") => void;
  onWeighIn: () => void;
  onChat: () => void;
}) {
  const tiles = TILES.filter((tile) => {
    if (tile.key === "weigh-in") return true;
    if (!coachEnabled) return false;
    if (tile.key === "camera" || tile.key === "upload") return photoEnabled;
    return true;
  });

  return (
    <motion.div id={id} role="group" aria-label="Add to your question" inert={!tray}
      aria-hidden={tray ? undefined : true}
      className={`${styles.tray} absolute inset-x-0 top-0 grid gap-2 px-3 pt-3`}
      style={{ opacity, y, bottom, gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
      {tiles.map((tile, index) => {
        const Icon = tile.icon;
        const tileDisabled = tile.key !== "chat" && disabled;
        const tileUnread = tile.key === "chat" && unread;
        return (
          <motion.button key={tile.key} type="button"
            aria-label={tileUnread ? `${tile.name}, ${UNREAD_SUFFIX}` : tile.name}
            aria-current={tile.key === "chat" && live ? "page" : undefined}
            disabled={tileDisabled}
            onClick={() => {
              if (tile.key === "chat") onChat();
              else if (tile.key === "weigh-in") onWeighIn();
              else onPick(tile.key);
            }}
            className={`${styles.trayTile} tap flex min-h-11 flex-col items-center justify-center gap-1 disabled:opacity-40`}
            initial={false} animate={tray ? { scale: 1 } : { scale: 0.85 }}
            transition={reduce ? INSTANT : { ...PRESS, delay: tray ? 0.04 * index : 0 }}
            whileTap={reduce ? undefined : { scale: 0.92 }}>
            <span className="relative flex">
              <Icon size={20} strokeWidth={1.6} aria-hidden="true" />
              {tile.key === "chat" && <UnreadDot show={unread} className="absolute -right-1 -top-1" />}
            </span>
            <span className="whitespace-nowrap text-caption font-medium">{tile.label}</span>
          </motion.button>
        );
      })}
    </motion.div>
  );
}

"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { dbFood } from "@/lib/food-db";
import type { Starter, StarterMark } from "@/lib/foods/starter";
import { starterVarietyOrder } from "@/lib/foods/starter-variety";
import type { FoodRole } from "@/lib/foods";
import { FADES, SPRINGS } from "@/lib/design/motion";
import Button from "@/components/ui/Button";
import { FoodsPickHint } from "./FoodsPickHint";
import { CHIP_FILL } from "./facts/chip-fill";
import { foodShortName } from "./food-display-names";
import { useFoodDiscArtReady } from "./food-disc-art";
import FoodDisc from "./FoodDisc";
import TileGrid from "./TileGrid";
import styles from "./FallingFoodPile.module.css";

const ROLES: readonly FoodRole[] = ["protein", "carb", "fat"];
const QUEUE_CAP = 14; const LANES = 4; const LANE_COOLDOWN = 3;
export const PILE_TIMING = { settleMs: 1800, spawnBaseMs: 1500, spawnJitterMs: 250, fallSeconds: 9 } as const;
const ROLE_SHARE: Record<FoodRole, number> = { protein: 5, carb: 6, fat: 3 };
type FallItem = { item: Starter; fallKey: number; lane: number; lanes: number };
type GameState = { falling: FallItem[]; issued: number; laneUsedAt: number[]; lastLane: number };

export const laneCount = (stageWidth: number): number => (stageWidth >= 420 ? LANES : LANES - 1);
const emptyGame = (): GameState => ({ falling: [], issued: 0, laneUsedAt: Array(LANES).fill(-LANE_COOLDOWN), lastLane: -2 });

/** Interleave eligible starters across roles in plate-variety order (capped at 14 for the fall). */
export function buildQueue(choices: readonly Starter[], cap: number = QUEUE_CAP): Starter[] {
  const byRole = ROLES.map((r) => starterVarietyOrder(choices.filter((i) => i.role === r)));
  const take = (shares: readonly number[], limit: number) => {
    const out: Starter[] = [];
    for (let i = 0; out.length < limit; i += 1) {
      let added = false;
      byRole.forEach((g, r) => { if (i < Math.min(g.length, shares[r]) && out.length < limit) { out.push(g[i]); added = true; } });
      if (!added) break;
    }
    return out;
  };
  if (cap > QUEUE_CAP) return take(ROLES.map(() => Infinity), cap);
  const shared = take(ROLES.map((r) => ROLE_SHARE[r]), cap);
  return shared.length >= Math.min(cap, choices.length) ? shared : take(ROLES.map(() => cap), cap);
}

export function pickLane(game: Pick<GameState, "issued" | "laneUsedAt" | "lastLane">, rand: number, lanes = LANES): number | null {
  const free = Array.from({ length: lanes }, (_, l) => l).filter((l) => game.issued - (game.laneUsedAt[l] ?? -LANE_COOLDOWN) >= LANE_COOLDOWN);
  if (free.length === 0) return null;
  const apart = free.filter((l) => Math.abs(l - game.lastLane) > 1);
  const pool = apart.length > 0 ? apart : free;
  return pool[Math.min(pool.length - 1, Math.floor(rand * pool.length))];
}

function spawnNext(queue: readonly Starter[], rand: number, lanes: number) {
  return (game: GameState): GameState => {
    if (game.falling.length >= 4 || game.issued >= queue.length) return game;
    const lane = pickLane(game, rand, lanes);
    if (lane === null) return game;
    const laneUsedAt = game.laneUsedAt.slice(); laneUsedAt[lane] = game.issued;
    return { falling: [...game.falling, { item: queue[game.issued], fallKey: game.issued, lane, lanes }], issued: game.issued + 1, laneUsedAt, lastLane: lane };
  };
}

const Instruction = ({ choices, marks, plannedMeals }: { choices: readonly Starter[]; marks: Record<string, StarterMark>; plannedMeals: number }) => (
  <div className="flex w-full flex-col gap-1">
    <p className="m-0 font-display text-[28px] leading-[1.1] tracking-display-md text-charcoal">Tap the foods you love</p>
    <FoodsPickHint choices={choices} marks={marks} plannedMeals={plannedMeals} />
  </div>
);

export default function FallingFoodPile({ choices, marks, onMark, shownIds, onShown, plannedMeals = 0 }: {
  choices: readonly Starter[]; plannedMeals?: number; marks: Record<string, StarterMark>;
  onMark: (id: string, mark: StarterMark) => void; shownIds?: readonly string[]; onShown?: (id: string) => void;
}) {
  const reduceMotion = useReducedMotion();
  useFoodDiscArtReady();
  const queue = useMemo(() => buildQueue(choices), [choices]); const deck = useMemo(() => buildQueue(choices, Infinity), [choices]);
  const [ownShown, setOwnShown] = useState<readonly string[]>([]); const shown = shownIds ?? ownShown;
  const markShown = (id: string) => (onShown ? onShown(id) : setOwnShown((cur) => (cur.includes(id) ? cur : [...cur, id])));
  const shownRef = useRef(shown); const resolvedKeys = useRef<Set<number>>(new Set()); const allowedIds = useRef<Set<string>>(new Set());
  useLayoutEffect(() => { shownRef.current = shown; }, [shown]);
  useLayoutEffect(() => { allowedIds.current = new Set(choices.map((i) => i.id)); }, [choices]);

  const sessionKey = `${choices.map((i) => i.id).join(",")}:${reduceMotion}`;
  const [session, setSession] = useState(() => ({ key: sessionKey, remaining: queue.filter((i) => !shown.includes(i.id)), game: emptyGame() }));
  if (session.key !== sessionKey) setSession({ key: sessionKey, remaining: queue.filter((i) => !shown.includes(i.id)), game: emptyGame() });
  const setGame = (update: (g: GameState) => GameState) => setSession((cur) => ({ ...cur, game: update(cur.game) }));
  const { remaining, game } = session;

  const stage = useRef<HTMLDivElement | null>(null); const [stageHeight, setStageHeight] = useState(360);
  const [stageWidth, setStageWidth] = useState(390); const lanesRef = useRef(laneCount(390));
  useLayoutEffect(() => { lanesRef.current = laneCount(stageWidth); }, [stageWidth]);
  useLayoutEffect(() => {
    const el = stage.current; if (!el) return;
    const report = () => { if (el.offsetHeight > 0) setStageHeight(el.offsetHeight); if (el.offsetWidth > 0) setStageWidth(el.offsetWidth); };
    report(); if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(report); observer.observe(el); return () => observer.disconnect();
  }, [reduceMotion]);

  const [listMode, setListMode] = useState(false);
  useEffect(() => {
    if (reduceMotion || listMode) return;
    resolvedKeys.current = new Set(); let cancelled = false; let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      if (cancelled) return;
      setGame(spawnNext(remaining, Math.random(), lanesRef.current));
      timer = setTimeout(tick, PILE_TIMING.spawnBaseMs + Math.round((Math.random() * 2 - 1) * PILE_TIMING.spawnJitterMs));
    };
    timer = setTimeout(tick, PILE_TIMING.settleMs);
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.key, listMode]);
  useEffect(() => {
    for (const { item } of game.falling) if (!shownRef.current.includes(item.id)) markShown(item.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.falling]);

  function resolve(fallKey: number, item: Starter, loved: boolean) {
    if (resolvedKeys.current.has(fallKey)) return;
    resolvedKeys.current.add(fallKey);
    setGame((cur) => ({ ...cur, falling: cur.falling.filter((d) => d.fallKey !== fallKey) }));
    if (!loved || !allowedIds.current.has(item.id)) return;
    onMark(item.id, "eats");
    if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(10);
  }

  const loved = choices.filter((i) => marks[i.id] === "eats");
  const finished = !reduceMotion && game.issued >= remaining.length && game.falling.length === 0;
  const tray = <div className={`${CHIP_FILL} flex min-h-12 w-full flex-wrap items-center gap-1.5 rounded-[16px] p-2`}
    data-testid="food-tray" aria-live="polite" aria-label={`${loved.length} loved`}>
    {loved.length === 0 ? <span className="px-1 text-caption text-graphite">Foods you love land here.</span>
      : loved.map((item) => {
        const full = dbFood(item.id)?.name ?? item.id;
        const chip = <Button size="sm" variant="tertiary" className="min-h-11 rounded-full"
          aria-label={`Remove ${full}`} onClick={() => onMark(item.id, "neutral")}>{foodShortName(item.id, full)}</Button>;
        return reduceMotion ? <span key={item.id}>{chip}</span>
          : <motion.span key={item.id} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={SPRINGS.bouncy}>{chip}</motion.span>;
      })}
  </div>;

  if (reduceMotion || finished || listMode) {
    const tiles = deck.map((i) => { const full = dbFood(i.id)?.name ?? i.id; return { id: i.id, label: foodShortName(i.id, full), ariaLabel: `Love ${full}` }; });
    const selected = new Set(deck.filter((i) => marks[i.id] === "eats").map((i) => i.id));
    return <div className="flex w-full flex-col gap-3" data-testid="falling-food-pile" data-state="grid">
      <Instruction choices={choices} marks={marks} plannedMeals={plannedMeals} />
      {finished && <p className="m-0 text-caption text-graphite">Here&rsquo;s the full list. Tap any you&rsquo;d eat.</p>}
      <TileGrid tiles={tiles} selected={selected} testId="food-grid" onToggle={(id, next) => onMark(id, next ? "eats" : "neutral")} />
      {tray}
    </div>;
  }

  return <div className="flex w-full flex-col gap-3" data-testid="falling-food-pile" data-state="falling">
    <Instruction choices={choices} marks={marks} plannedMeals={plannedMeals} />
    <Button variant="tertiary" size="md" block className="min-h-11" onClick={() => setListMode(true)}>Just pick from the list</Button>
    <div ref={stage} className={`${styles.stage} -mx-4 w-[calc(100%+32px)]`} data-testid="food-pile">
      <AnimatePresence key={session.key}>
        {game.falling.map(({ item, fallKey, lane, lanes }) => {
          const full = dbFood(item.id)?.name ?? item.id;
          return <motion.div key={fallKey} className={styles.lane} data-lane={lane}
            style={{ "--lane": lane / (lanes - 1) } as CSSProperties}
            initial={{ y: -112 }} animate={{ y: stageHeight }} exit={{ scale: 0, opacity: 0, transition: FADES.quick }}
            transition={{ duration: PILE_TIMING.fallSeconds + (((fallKey * 37) % 9) - 4) / 4, ease: "linear" }}
            onAnimationComplete={() => resolve(fallKey, item, false)}>
            <motion.div animate={{ rotate: [-6, 6, -6] }} transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}>
              <FoodDisc id={item.id} shortName={foodShortName(item.id, full)} label={`Love ${full}`}
                pressed={false} variant="tertiary" onToggle={() => resolve(fallKey, item, true)} />
            </motion.div>
          </motion.div>;
        })}
      </AnimatePresence>
    </div>
    {tray}
  </div>;
}

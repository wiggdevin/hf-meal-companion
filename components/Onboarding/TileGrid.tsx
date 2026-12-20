"use client";

import FoodDisc from "./FoodDisc";

export type Tile = { id: string; label: string; ariaLabel: string };
const COLUMNS = { 3: "grid-cols-3", 4: "grid-cols-4" } as const;

export default function TileGrid({ tiles, selected, onToggle, columns = 4, size = "sm", testId = "tile-grid" }: {
  tiles: readonly Tile[]; selected: ReadonlySet<string>; onToggle: (id: string, next: boolean) => void;
  columns?: keyof typeof COLUMNS; size?: "sm" | "md"; testId?: string;
}) {
  return <div className={`grid w-full ${COLUMNS[columns]} justify-items-center gap-x-1 gap-y-2`} data-testid={testId}>
    {tiles.map((t) => {
      const pressed = selected.has(t.id);
      return <FoodDisc key={t.id} id={t.id} shortName={t.label} size={size} label={t.ariaLabel}
        pressed={pressed} variant={pressed ? "primary" : "tertiary"} onToggle={() => onToggle(t.id, !pressed)} />;
    })}
  </div>;
}

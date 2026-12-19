"use client";

import { Heart } from "lucide-react";
import dark from "./AfterDarkCards.module.css";

export type MealFavorite = { on: boolean; pending?: boolean; onToggle: () => void };

export default function MealFavoriteHeart({ label, favorite }: { label: string; favorite: MealFavorite }) {
  return <button type="button" aria-disabled={favorite.pending || undefined} aria-busy={favorite.pending || undefined}
    data-meal-favorite={favorite.on ? "on" : "off"}
    aria-label={favorite.on ? `Remove ${label} from favorite meals` : `Save ${label} as a favorite meal`}
    onClick={(e) => { e.stopPropagation(); if (!favorite.pending) favorite.onToggle(); }} className={dark.heart}>
    <Heart aria-hidden="true" size={18} strokeWidth={2} fill={favorite.on ? "currentColor" : "none"} />
  </button>;
}

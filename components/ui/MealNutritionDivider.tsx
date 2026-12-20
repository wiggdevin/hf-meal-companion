"use client";
import { motion, useReducedMotion } from "motion/react";
import type { Macros } from "@/lib/types";
import { feedbackStateProps, type ActionFeedbackPhase } from "./ActionFeedback";
import styles from "./MealNutritionDivider.module.css";

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
export const macroLabel = (m: Macros) =>
  `${fmt(m.kcal)} calories: ${fmt(m.protein)} grams protein, ${fmt(m.carbs)} grams carbs, ${fmt(m.fat)} grams fat`;
export const MealCalories = ({ kcal }: { kcal: number }) => <span data-meal-calories="true" className={styles.calorie}>
  <strong className="kcal numeral text-numeral-md leading-none">{fmt(kcal)}</strong><span className={styles.kcalUnit}>kcal</span></span>;
export function MealEatenButton({ eaten, label, feedback, onToggleEaten, className = "" }: {
  eaten: boolean; label: string; feedback?: ActionFeedbackPhase; onToggleEaten: () => void; className?: string;
}) {
  const reduce = useReducedMotion(), ep = feedbackStateProps(feedback), busy = feedback === "pending";
  return <button type="button" onClick={() => { if (!busy) onToggleEaten(); }} aria-disabled={busy || undefined}
    aria-busy={busy || undefined} data-feedback-state={ep["data-feedback-state"]} data-eaten={eaten ? "true" : "false"}
    data-consume-control="tick" aria-label={eaten ? `Eaten, ${label}. Undo` : `Mark eaten, ${label}`}
    className={`${ep.className} ${styles.eatenZone} ${className}`}>
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" fill={eaten ? "currentColor" : "none"} />
      {eaten && <motion.path data-tick="" className={styles.tick} d="m8 12.4 2.8 2.8L16.2 9.6" strokeWidth="2.2"
        strokeLinecap="round" strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }}
        transition={{ duration: reduce ? 0 : 0.26, ease: [0.23, 1, 0.32, 1] }} />}
    </svg>{eaten ? "Eaten" : "Log"}</button>;
}

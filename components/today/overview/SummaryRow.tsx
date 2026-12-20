"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { useReducedMotionConfig } from "motion/react";
import CardFrame from "@/components/ui/CardFrame";
import { buttonClasses } from "@/components/ui/Button";
import { GRAM_MACROS, MACRO_SPEC, formatMacro } from "@/components/nutrition/spec";
import { balance, share } from "@/components/today/LiveWidgetPanels";
import { balanceBound, boundWords, eatenBound, withBound } from "@/lib/nutrition-display";
import type { Macros } from "@/lib/types";
import styles from "@/components/today/overview/OverviewFace.module.css";

const NUTRIENTS_ID = "day-nutrients", pct = (v: number) => `${Math.round(v * 100)}%`;
const watchNutrients = (cb: () => void) => {
  const obs = new MutationObserver(cb); obs.observe(document.body, { childList: true, subtree: true });
  return () => obs.disconnect();
};

/** Overview lead energy and macro summary; falls back to a profile setup prompt without targets. */
export default function SummaryRow({ targets, consumed, partial }: { targets: Macros | null; consumed: Macros; partial: boolean }) {
  const reduce = useReducedMotionConfig() ?? false;
  const anchored = useSyncExternalStore(watchNutrients, () => document.getElementById(NUTRIENTS_ID) !== null, () => true);
  if (!targets) {
    return <CardFrame size="sm" as="section" aria-label="Daily targets" title="Finish your profile"
      meta="Add your details to see daily targets."
      aside={<a href="/settings" className={buttonClasses({ variant: "primary" })}>Set up</a>} />;
  }
  const kcal = balance("kcal", { targets, consumed });
  const leftW = boundWords(balanceBound(partial, kcal.over)), eatenW = boundWords(eatenBound(partial));
  const spoken = [
    `${withBound(`${formatMacro(kcal.amount)} kcal`, balanceBound(partial, kcal.over))} ${kcal.over ? "over" : "left"}`,
    `${withBound(formatMacro(consumed.kcal), eatenBound(partial))} of ${formatMacro(targets.kcal)} kcal eaten`,
    `${GRAM_MACROS.map((k) => `${MACRO_SPEC[k].label} ${withBound(formatMacro(consumed[k]), eatenBound(partial))} of ${formatMacro(targets[k])} grams`).join(", ")}`,
    anchored ? "Show nutrients" : "Open week",
  ].join(". ");
  const card = <CardFrame size="sm" as="section" aria-label={anchored ? spoken : undefined}
    onClick={anchored ? () => document.getElementById(NUTRIENTS_ID)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }) : undefined}>
    <div className={styles.summary} aria-hidden="true" data-over={kcal.over || undefined}>
      <span className={styles.eyebrow}>Energy</span>
      <div className={styles.lead}>
        <span className={`${styles.numeral} font-display`}>{formatMacro(kcal.amount)}</span>
        <span className={styles.leadText}>
          <span className={styles.leadWord}>{leftW && `${leftW} `}kcal {kcal.over ? "over" : "left"}</span>
          <span className={styles.leadMeta}>{eatenW && `${eatenW} `}{formatMacro(consumed.kcal)} of {formatMacro(targets.kcal)} eaten</span>
        </span>
      </div>
      <span className={styles.kcalTrack}><span className={styles.kcalFill} style={{ width: pct(share(consumed.kcal, targets.kcal)) }} /></span>
      <ul className={styles.macros}>
        {GRAM_MACROS.map((k) => <li key={k} className={styles.macro} data-macro={k}>
          <span className={styles.macroHead}>
            <span className={styles.macroLabel}>{MACRO_SPEC[k].label}</span>
            <span className={styles.macroValue}>
              <span className={`${MACRO_SPEC[k].ink} ${styles.macroNow}`}>{formatMacro(consumed[k])}</span>/{formatMacro(targets[k])} g
            </span>
          </span>
          <span className={styles.macroTrack}><span className={styles.macroFill} style={{ width: pct(share(consumed[k], targets[k])) }} /></span>
        </li>)}
      </ul>
    </div>
  </CardFrame>;
  return anchored ? card : <Link href="/week" aria-label={spoken} className="block">{card}</Link>;
}

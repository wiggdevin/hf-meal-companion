"use client";
import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import OnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import Button from "@/components/ui/Button";
import { isProfileComplete } from "@/lib/profile/energy";
import { browserClient } from "@/lib/supabase/client";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { kgToLb } from "@/lib/health/units";
import { formatHeight } from "@/lib/units/height";
import type { Goal, Macros, Settings } from "@/lib/types";
import styles from "./AppProfileCard.module.css";
import type { TargetsStatus } from "./use-settings-controller";

const GOAL_LABEL: Record<Goal, string> = { lose_fat: "Fat loss", recomp: "Recomposition", maintain: "Maintenance", gain_muscle: "Muscle gain" };
const SEX_LABEL: Record<string, string> = { female: "Female", male: "Male", unspecified: "Prefer not to say" };
export function profileProgress(s: Settings): number {
  const filled = [Boolean(s.sex && s.sex in SEX_LABEL), typeof s.birthYear === "number", typeof s.heightCm === "number",
    typeof s.weightKg === "number", s.activityLevel != null, s.goal != null];
  return Math.round((filled.filter(Boolean).length / filled.length) * 100);
}
export function profileStatusLabel(ready: boolean, targetsStatus: TargetsStatus): string | null {
  if (!ready) return "Setup needed";
  if (targetsStatus === "ready") return "Plan ready";
  return targetsStatus === "loading" ? null : targetsStatus === "needs_profile" ? "No targets yet" : "Targets unavailable";
}

export default function AppProfileCard({ settings, setup, training, rest, targetsStatus, onProfileSaved, onEditProfile }: {
  settings: Settings; setup: boolean; training: Macros | null; rest: Macros | null;
  targetsStatus?: TargetsStatus; onProfileSaved?: () => void; onEditProfile?: () => void;
}) {
  const reducedMotion = useReducedMotion(), [email, setEmail] = useState<string | null>(null);
  const [identityLoaded, setIdentityLoaded] = useState(false), [editorOpen, setEditorOpen] = useState(false);
  const ready = isProfileComplete(settings), targetsReady = training !== null && rest !== null;
  useEffect(() => {
    let live = true;
    void browserClient().auth.getSession().then(
      ({ data }) => { if (live) { setEmail(data.session?.user.email ?? null); setIdentityLoaded(true); } },
      () => { if (live) setIdentityLoaded(true); },
    );
    return () => { live = false; };
  }, []);

  const protein = training?.protein ?? rest?.protein ?? null;
  const statusLabel = profileStatusLabel(ready, targetsReady ? "ready" : targetsStatus ?? "failed");
  const weight = settings.weightKg == null ? "—" : settings.weightUnit === "kg"
    ? `${Math.round(settings.weightKg * 10) / 10} kg` : `${Math.round(kgToLb(settings.weightKg) * 10) / 10} lb`;
  const details = [
    ["Height", formatHeight(settings.heightCm ?? null, settings.heightUnit ?? "ft_in")], ["Weight", weight],
    ["Age", settings.birthYear ? String(new Date().getFullYear() - settings.birthYear) : "—"],
    ["Sex", (settings.sex && SEX_LABEL[settings.sex]) || "—"], ["Body fat", settings.bodyFatPct == null ? "—" : `${settings.bodyFatPct}%`],
  ];
  const stats = [
    ["Training day", training ? training.kcal.toLocaleString("en-US") : "—", training ? "kcal" : undefined, training ? "kcal" : undefined],
    ["Rest day", rest ? rest.kcal.toLocaleString("en-US") : "—", rest ? "kcal" : undefined, rest ? "kcal" : undefined],
    ["Protein", protein === null ? "—" : String(protein), protein === null ? undefined : "g", protein === null ? undefined : "macro-ink-protein"],
  ] as const;
  const bodyCopy = !ready ? "Finish your details so every meal can be sized to you."
    : targetsReady ? "Your targets stay connected to the profile and food rules that shape your day."
    : targetsStatus === "loading" ? "Your body profile is complete. Loading your targets…"
    : targetsStatus === "needs_profile" ? "Your body profile is complete. Your targets are still being worked out."
    : "Your body profile is complete. Your targets will show once you’re back online.";

  return <>
    <motion.div className="shell" initial={reducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: "easeOut" }}>
      <div className="surface flex flex-col gap-4 p-5">
        <div className="flex items-start gap-4">
          <div role="img" aria-label={ready ? "Profile ready" : "Profile setup needed"}
            className={`${styles.avatarRing} grid size-16 shrink-0 place-items-center rounded-full p-[3px]`}
            style={{ "--profile-progress": `${ready ? 100 : profileProgress(settings)}%` } as React.CSSProperties}>
            <span className={`${styles.avatarCore} grid size-full place-items-center rounded-full font-display text-heading font-semibold text-charcoal`}>
              {email?.trim().charAt(0).toUpperCase() || "S"}</span>
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="m-0 min-w-0 font-display text-subheading font-semibold leading-tight tracking-heading-sm text-charcoal [text-wrap:balance]">Your profile</h3>
              {statusLabel && <span className={`${styles.tag} shrink-0 rounded-full px-2.5 py-1 text-caption font-medium text-graphite`}>{statusLabel}</span>}
            </div>
            <p className="m-0 mt-1 truncate text-caption text-muted">{!identityLoaded ? "Checking account…" : email ?? "Account details unavailable"}</p>
            <p className="m-0 mt-3 text-caption leading-relaxed text-graphite [text-wrap:pretty]">{bodyCopy}</p>
          </div>
        </div>
        <div className={`${styles.statGrid} grid grid-cols-3`}>
          {stats.map(([label, value, unit, ink]) => <div key={label} className={`${styles.stat} flex min-w-0 flex-col items-center gap-2 px-2 py-4 text-center`}>
            <p className="m-0 whitespace-nowrap text-caption font-medium text-muted">{label}</p>
            <p className="m-0 flex items-baseline gap-1 whitespace-nowrap leading-none tabular-nums">
              <span className={`numeral text-numeral-md ${ink ?? "text-charcoal"}`}>{value}</span>
              {unit && <span className="text-caption font-medium text-muted">{unit}</span>}
            </p>
          </div>)}
        </div>
        <dl className="m-0 grid grid-cols-3 gap-x-3 gap-y-3">
          {details.map(([l, v]) => <div key={l} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-tiny font-medium text-muted">{l}</dt>
            <dd className="m-0 truncate text-caption font-medium tabular-nums text-charcoal">{v}</dd>
          </div>)}
        </dl>
        <div className="flex flex-wrap gap-2">
          {[settings.goal ? GOAL_LABEL[settings.goal] : "Goal not set", settings.mealsPerDay ? `${settings.mealsPerDay} meals` : "Flexible meals"]
            .map((t) => <span key={t} className={`${styles.tag} rounded-full px-3 py-1.5 text-caption text-graphite`}>{t}</span>)}
        </div>
        <Button variant="primary" className="w-full font-medium" onClick={() => (onEditProfile ? onEditProfile() : setEditorOpen(true))}>
          {setup || !ready ? "Finish profile" : "Edit profile"}</Button>
      </div>
    </motion.div>
    {!onEditProfile && editorOpen && <OnboardingFlow initial={0} returnTo="/settings" offerDevice={setup}
      onFinished={() => { setEditorOpen(false); globalThis.dispatchEvent?.(new Event(SYNCED_EVENT)); onProfileSaved?.(); }} />}
  </>;
}

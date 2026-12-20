"use client";
import { useRef, useState } from "react";
import ActionFeedbackToast from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import MascotPicker from "@/components/today/care/MascotPicker";
import { MASCOTS, type MascotKey } from "@/components/today/island/mascots";
import { MASCOT_EVENT, useMascot } from "@/components/today/island/well-pet";
import { syncProfileSettings } from "@/lib/coach/apply-profile";
import { assertCurrent, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { enqueueCompanionWrite, setCompanionShown, useHiddenCompanions } from "@/lib/today/companion-visibility";
import { loadStore, saveStoreFor } from "@/lib/store";
import Card from "./Card";
import SettingsSection from "./Section";
import styles from "./CompanionSection.module.css";
import { CAPTION } from "./settings-styles";
import { SETTINGS_WRITE_FAILED, useSettingsWrite } from "./use-settings-write";

export default function CompanionSection() {
  const stored = useMascot(), [pending, setPending] = useState<MascotKey | null>(null), latest = useRef(0), hidden = useHiddenCompanions();
  const { feedback, write } = useSettingsWrite(({ mascot, seq, h }: { mascot: MascotKey; seq: number; h: AccountHandle | null }) =>
    enqueueCompanionWrite(async () => {
      try {
        if (!h) throw new Error("No account is signed in."); assertCurrent(h);
        await syncProfileSettings({ ...loadStore().settings, mascot }, h, ["mascot"]); assertCurrent(h);
        const now = loadStore(); saveStoreFor(h, { ...now, settings: { ...now.settings, mascot } }, { silent: true });
        window.dispatchEvent(new Event(MASCOT_EVENT));
      } finally { if (seq === latest.current) setPending(null); }
    }));
  const selected = pending ?? stored, name = MASCOTS[selected].name, shown = !hidden.includes(selected);
  return <SettingsSection title="Your companion">
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    <Card feedback={feedback.phase}>
      <p className={`m-0 ${CAPTION}`}>Who keeps you company on Today. Your Seeds and items stay yours.</p>
      <div className={`matte ${styles.well}`}><MascotPicker value={selected} hidden={hidden}
        onChange={(mascot) => { const seq = ++latest.current; setPending(mascot); write({ mascot, seq, h: currentAccountOrNull() }); }} /></div>
      <div className={styles.showRow}><span className="text-body text-charcoal">{`Show ${name} on Today`}</span>
        <Button variant="secondary" size="sm" role="switch" aria-checked={shown} aria-label={`Show ${name} on Today`} className="shrink-0"
          onClick={() => void feedback.run(() => setCompanionShown(selected, !shown), { kind: "commit", failureMessage: SETTINGS_WRITE_FAILED })}>
          {shown ? "On" : "Off"}</Button></div>
    </Card>
  </SettingsSection>;
}

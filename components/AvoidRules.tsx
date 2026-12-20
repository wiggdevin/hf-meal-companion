"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { Pill } from "@/components/Sheet";
import type { ConstraintsPut } from "@/lib/coach/types";
import { loadConstraints, saveConstraints, type Profile } from "@/lib/constraints-client";
import { ALLERGEN_KEYS, CATEGORY_KEYS, ruleHelp, ruleLabel } from "@/lib/reference";
import { ASSISTANT_NAME } from "@/lib/brand";
import type { CustomRule } from "@/lib/policy/custom-rules";
import { LITERAL_NAME_MESSAGE, isLiteralName } from "@/components/custom-rule-text";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { SendGlyph } from "@/components/coach/round-button";

const CARD_TITLE = "m-0 text-title", CAPTION = "m-0 text-tiny font-normal text-muted";
const REMOVE_RULE = "tap flex min-h-11 min-w-11 shrink-0 items-center justify-center text-caption font-light text-graphite underline disabled:opacity-40";
const without = (list: readonly string[], v: string) => list.filter((e) => e !== v);
const toggle = (list: readonly string[], v: string) => (list.includes(v) ? without(list, v) : [...list, v]);
const Card = ({ children }: { children: ReactNode }) => <section className="shell"><div className="surface flex flex-col gap-3 p-4">{children}</div></section>;

export const isRuleListEmpty = (profile: Profile | null): boolean => profile === null || (
  !profile.avoid_allergens.length && !profile.banned_categories.length && !(profile.custom_rules?.length) && !profile.conditions.length
);

export default function AvoidRules({ initial, children }: { initial?: Profile; children?: ReactNode }) {
  const [data, setData] = useState<{ profile: Profile | null; rev: number; loadFailed: boolean; attempt: number }>({
    profile: initial ?? null, rev: 0, loadFailed: false, attempt: 0,
  });
  const [online, setOnline] = useState(true);
  const [picking, setPicking] = useState(false);
  const [ruleForm, setRuleForm] = useState<{ text: string; kind: CustomRule["kind"]; editing: string | null; status: string | null }>({
    text: "", kind: "guidance", editing: null, status: null,
  });
  const [conditionsDraft, setConditionsDraft] = useState<string | null>(null);
  const feedback = useActionFeedback();
  const conditionsFeedback = useActionFeedback();
  const ruleErrorId = useId();

  useEffect(() => {
    let waiting = false, live = true;
    const sync = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine && waiting) { waiting = false; setData((d) => ({ ...d, attempt: d.attempt + 1 })); }
    };
    sync(); window.addEventListener("online", sync); window.addEventListener("offline", sync);
    if (initial === undefined) {
      void loadConstraints().then((loaded) => {
        if (!live) return;
        if (!loaded) { if (navigator.onLine) setData((d) => ({ ...d, loadFailed: true })); else waiting = true; return; }
        setData((d) => ({ ...d, loadFailed: false, profile: loaded.profile, rev: loaded.rev }));
      });
    }
    return () => { live = false; window.removeEventListener("online", sync); window.removeEventListener("offline", sync); };
  }, [initial, data.attempt]);

  async function save(patch: ConstraintsPut, channel = feedback): Promise<boolean> {
    setRuleForm((f) => ({ ...f, status: null }));
    return (await channel.run(async () => {
      const r = await saveConstraints(patch, data.rev);
      if (r.status === "conflict") { setData((d) => ({ ...d, profile: r.profile, rev: r.rev })); throw new Error("Your rules changed elsewhere. Check them and try again."); }
      if (r.status === "error") throw new Error(r.message);
      setData((d) => ({ ...d, profile: r.profile, rev: r.rev }));
      return true;
    }, { kind: "commit", successMessage: "Saved.", failureMessage: (e) => (e instanceof Error ? e.message : "That did not save. Try again.") })).ok;
  }

  const { profile, rev, loadFailed } = data;
  const ready = profile !== null && online && feedback.phase !== "pending" && conditionsFeedback.phase !== "pending";
  const allergens = profile?.avoid_allergens ?? [], categories = profile?.banned_categories ?? [];
  const conditions = (profile?.conditions ?? []).join(", "), customRules = profile?.custom_rules ?? [];
  const saveConditions = () => ready && void save({
    baseRev: rev, conditions: (conditionsDraft ?? conditions).split(",").map((s) => s.trim()).filter(Boolean),
  }, conditionsFeedback).then((ok) => { if (ok) setConditionsDraft(null); });

  const pillRow = (label: string, keys: readonly string[], active: readonly string[], field: "avoidAllergens" | "bannedCategories") => <>
    <span className="text-overline uppercase text-muted">{label}</span>
    <div className="flex flex-wrap gap-2">
      {keys.map((k) => <Pill key={k} active={active.includes(k)} disabled={!ready} onClick={() => ready && void save({ baseRev: rev, [field]: toggle(active, k) })}>{ruleLabel(k)}</Pill>)}
    </div>
  </>;
  const ruleSection = (title: string, subtitle: string, keys: readonly string[], field: "avoidAllergens" | "bannedCategories") => keys.length > 0 && (
    <Card>
      <h2 className={CARD_TITLE}>{title}</h2><p className={CAPTION}>{subtitle}</p>
      <div className="flex flex-col">
        {keys.map((k, i) => (
          <div key={k} className={`flex items-center gap-3 py-2 ${i === keys.length - 1 ? "" : "border-b border-hairline"}`}>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span className="text-body font-medium">{ruleLabel(k)}</span>{ruleHelp(k) && <span className={CAPTION}>{ruleHelp(k)}</span>}</span>
            <button type="button" disabled={!ready} aria-label={`Remove ${ruleLabel(k)}`} className={REMOVE_RULE}
              onClick={() => ready && void save({ baseRev: rev, [field]: without(keys, k) })}>Remove</button>
          </div>
        ))}
      </div>
    </Card>
  );
  const picker = picking ? (
    <Card>
      <h2 className={CARD_TITLE}>Add a rule</h2>
      {pillRow("Allergens", ALLERGEN_KEYS, allergens, "avoidAllergens")}
      {pillRow("Off the plan", CATEGORY_KEYS, categories, "bannedCategories")}
      <button type="button" onClick={() => setPicking(false)} className="tap min-h-11 self-start px-1 text-caption font-normal text-graphite underline">Done</button>
    </Card>
  ) : null;
  const addBtn = (disabled: boolean, label = "Add a rule", onClick = () => setPicking(true)) =>
    <Button variant="secondary" disabled={disabled} onClick={onClick} className="self-start">{label}</Button>;

  return <>
    {children}
    {profile === null ? (
      <Card>
        <h2 className={CARD_TITLE}>Food rules</h2>
        {loadFailed ? <Notice tone="error" title="Could not load your rules." />
          : online ? <p className={CAPTION}>Checking your rules…</p> : <Notice tone="attention" title="Your rules load when you are back online." />}
        {loadFailed ? addBtn(false, "Retry", () => setData((d) => ({ ...d, loadFailed: false, attempt: d.attempt + 1 }))) : addBtn(true)}
      </Card>
    ) : isRuleListEmpty(profile) ? <>
      <Card>
        <h2 className={CARD_TITLE}>Food rules</h2>
        <Notice tone="neutral" title="No food rules yet">Add one and {ASSISTANT_NAME}, search and the scanner all block it.</Notice>
        {addBtn(!ready)}
      </Card>{picker}
    </> : <>
      {addBtn(!ready)}{picker}
      {ruleSection("Allergens", `The plan is built without these. Search, the scanner and ${ASSISTANT_NAME} block them.`, allergens, "avoidAllergens")}
      {ruleSection("Off the plan", `${ASSISTANT_NAME} and search block these too.`, categories, "bannedCategories")}
    </>}
    <Card>
      <h2 className={CARD_TITLE}>Custom rules</h2>
      <p className={CAPTION}>Exclude an ingredient or cuisine by name. Save other preferences as guidance; guidance does not block foods.</p>
      {customRules.map((rule) => (
        <div key={rule.id} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-caption">{rule.text} · {rule.kind === "guidance" ? "Guidance only" : `${rule.kind} exclusion`}</span>
          <button type="button" disabled={!ready} aria-label={`Edit ${rule.text}`} className={REMOVE_RULE}
            onClick={() => setRuleForm((f) => ({ ...f, editing: rule.id, text: rule.text, kind: rule.kind }))}>Edit</button>
          <button type="button" disabled={!ready} aria-label={`Remove ${rule.text}`} className={REMOVE_RULE}
            onClick={() => void save({ baseRev: rev, customRules: customRules.filter((i) => i.id !== rule.id) })}>Remove</button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Rule type">
        {(["ingredient", "cuisine", "guidance"] as const).map((kind) => (
          <Button key={kind} size="sm" role="radio" aria-checked={ruleForm.kind === kind}
            variant={ruleForm.kind === kind ? "primary" : "tertiary"} disabled={!ready}
            onClick={() => setRuleForm((f) => ({ ...f, kind }))}>{kind === "guidance" ? "Guidance only" : kind}</Button>
        ))}
      </div>
      <input aria-label="Custom food rule" placeholder="e.g. garlic" className="well min-h-11 px-3 text-caption"
        aria-describedby={ruleForm.status ? ruleErrorId : undefined} aria-invalid={ruleForm.status ? true : undefined}
        disabled={!ready} value={ruleForm.text} maxLength={80}
        onChange={(e) => setRuleForm((f) => ({ ...f, text: e.target.value, status: null }))}
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      {ruleForm.status && <div id={ruleErrorId}><Notice tone="error" title={ruleForm.status} /></div>}
      <div className="flex gap-2">
        <Button variant="secondary" disabled={!ready || ruleForm.text.trim().length < 2} className="self-start" onClick={async () => {
          const text = ruleForm.text.trim();
          if (!ready || text.length < 2) return;
          if (ruleForm.kind !== "guidance" && !isLiteralName(text)) { setRuleForm((f) => ({ ...f, status: LITERAL_NAME_MESSAGE })); return; }
          const next = [...customRules.filter((i) => i.id !== ruleForm.editing), { id: ruleForm.editing ?? crypto.randomUUID(), kind: ruleForm.kind, text }];
          if (await save({ baseRev: rev, customRules: next })) setRuleForm((f) => ({ ...f, editing: null, text: "" }));
        }}>{ruleForm.editing ? "Save rule" : "Add rule"}</Button>
        {ruleForm.editing && <button type="button" className={REMOVE_RULE} onClick={() => setRuleForm((f) => ({ ...f, editing: null, text: "" }))}>Cancel</button>}
      </div>
    </Card>
    <Card>
      <h2 className={CARD_TITLE}>Conditions</h2><p className={CAPTION}>What {ASSISTANT_NAME} knows about your health.</p>
      <input key={conditions} value={conditionsDraft ?? conditions} disabled={!ready} aria-label="Conditions, separated by commas"
        className="well min-h-[44px] px-3 text-caption font-normal text-charcoal outline-none disabled:opacity-40"
        onChange={(e) => setConditionsDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveConditions(); } }} />
      <Button variant="secondary" disabled={!ready || conditionsDraft === null || conditionsFeedback.controlProps.disabled}
        aria-label="Save conditions" className={`self-start ${conditionsFeedback.controlProps.className}`}
        data-feedback-state={conditionsFeedback.controlProps["data-feedback-state"]} confirmLabel="Saved"
        aria-busy={conditionsFeedback.controlProps["aria-busy"]} leading={<SendGlyph />} onClick={saveConditions}>Save conditions</Button>
    </Card>
    {!online && <Notice tone="attention" title="Needs a connection to change." className="px-1.5" />}
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    <ActionFeedbackToast notice={conditionsFeedback.notice} onDismiss={conditionsFeedback.dismiss} />
  </>;
}

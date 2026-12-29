"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Pill } from "@/components/Sheet";
import Button from "@/components/ui/Button";
import HalalKosherNote, { holdingProfileIds } from "@/components/HalalKosherNote";
import Notice from "@/components/ui/Notice";
import { loadConstraints, saveConstraints } from "@/lib/constraints-client";
import type { CustomRule } from "@/lib/policy/custom-rules";
import { LITERAL_NAME_MESSAGE, MAX_RULE_LENGTH, isLiteralName, isSavableText } from "@/components/custom-rule-text";
import { currentAccountOrNull, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { confirmProfileInstance, fetchProfileInstances, removeProfileInstance, type FacetConfirmation }
  from "@/lib/profile/instances-client";
import { isMedicalItem, itemLabel, needsOwnConfirmation, type ProfileSummary, type ProfileSummaryItem }
  from "@/lib/policy/profiles/confirm-item";
import { PROFILE_TIME_WINDOWS } from "@/lib/policy/profiles/time-windows";
import { todayIso } from "@/lib/settings/date";
import type { ProfileInstance } from "@/lib/policy/profiles/types";

const CAPTION = "text-tiny font-normal text-muted"; const LABEL = "text-caption font-normal";
const MIN_QUERY = 2; const MAX_CUSTOM_RULES = 30;
const KIND_LABEL: Record<CustomRule["kind"], string> = { ingredient: "Ingredient", cuisine: "Cuisine", guidance: "Guidance only" };
const SAVED_LABEL: Record<CustomRule["kind"], string> = { ingredient: "Avoid this ingredient", cuisine: "Avoid this cuisine", guidance: "Guidance only" };
const SAVE_ERROR = "Couldn’t save this rule. Check your connection and try again.";
const REMOVE_ERROR = "Couldn’t remove this rule. Check your connection and try again.";
type NewCustomRule = { kind: CustomRule["kind"]; text: string };
type OnConfirm = (profileId: string, confirmations: FacetConfirmation[], options?: Record<string, boolean>) => void;

const matches = (p: ProfileSummary, query: string) => {
  const needle = query.trim().toLowerCase();
  return needle.length >= MIN_QUERY && (p.label.toLowerCase().includes(needle) || p.synonyms.some((s) => s.toLowerCase().includes(needle)));
};
const blanketConfirmations = (p: ProfileSummary): FacetConfirmation[] =>
  p.items.filter((i) => !needsOwnConfirmation(p, i)).map((i) => ({ facet: i.facet, confirmed: true }));

/** A save disables or removes the button that started it. When that drops focus, the group's heading takes it. */
function useFocusAfterSave(busy: boolean) {
  const heading = useRef<HTMLHeadingElement>(null); const wasBusy = useRef(busy);
  useEffect(() => {
    const active = document.activeElement;
    const lost = !active || active === document.body || (active instanceof HTMLButtonElement && active.disabled);
    if (wasBusy.current && !busy && lost) heading.current?.focus({ preventScroll: true });
    wasBusy.current = busy;
  }, [busy]);
  return heading;
}

function CustomRuleComposer({ suggestion, noMatch, rules, onAdd }: {
  suggestion: string; noMatch: boolean; rules: readonly CustomRule[]; onAdd: (rule: NewCustomRule) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null); const [kind, setKind] = useState<CustomRule["kind"]>("ingredient");
  const [message, setMessage] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const value = draft ?? (noMatch ? suggestion.trim().slice(0, MAX_RULE_LENGTH) : "");
  const text = value.trim();
  const full = rules.length >= MAX_CUSTOM_RULES; const heading = useFocusAfterSave(busy);
  async function add() {
    if (!isSavableText(text) || busy || full) return;
    if (kind !== "guidance" && !isLiteralName(text)) { setMessage(LITERAL_NAME_MESSAGE); return; }
    setBusy(true); setMessage(null);
    const saved = await onAdd({ kind, text });
    setBusy(false);
    if (saved) setDraft(""); else setMessage("That did not save. Try again.");
  }
  return <div className="flex flex-col gap-2 border-t border-graphite/20 pt-3">
    <h3 ref={heading} tabIndex={-1} className={`m-0 outline-none ${LABEL} font-medium`}>Add your own food rule</h3>
    <p className={`m-0 ${CAPTION}`}>
      {noMatch ? `No profile matches “${suggestion.trim()}”. ` : ""}Exclude one ingredient or cuisine by name. Guidance only does not block foods.
    </p>
    <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
      <legend className="sr-only">Rule type</legend>
      {(["ingredient", "cuisine", "guidance"] as const).map((opt) => (
        <label key={opt} className="tap flex min-h-11 items-center gap-2 text-caption">
          <input type="radio" name="custom-rule-kind" value={opt} checked={kind === opt} onChange={() => setKind(opt)} />{KIND_LABEL[opt]}
        </label>
      ))}
    </fieldset>
    <input aria-label="Custom food rule" placeholder="e.g. garlic" maxLength={MAX_RULE_LENGTH} value={value}
      onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
      className="well min-h-11 px-3 py-2 outline-none text-body" />
    <Button variant="secondary" className="self-start" disabled={busy || full || !isSavableText(text)} onClick={() => void add()}>Add rule</Button>
    {full && <p className={`m-0 ${CAPTION}`}>You have {MAX_CUSTOM_RULES} custom rules, the most allowed. Remove one in Foods › Avoids to add another.</p>}
    {message && <Notice tone="error" title={message} />}
    {rules.map((r) => <p key={r.id} className={`m-0 ${CAPTION}`}>{r.text} · {SAVED_LABEL[r.kind]}</p>)}
  </div>;
}

/** A rule with an end date stays off without one, so it is asked for here. It lasts to the end of that day. */
function OwnItem({ item, dated, on, busy, onConfirm }: {
  item: ProfileSummaryItem; dated: boolean; on: boolean; busy: boolean; onConfirm: (expiresAt?: string) => void;
}) {
  const [day, setDay] = useState("");
  const label = itemLabel(item), today = todayIso(), valid = day.length === 10 && day >= today;
  return <div className="flex flex-wrap items-center justify-between gap-3">
    <span className={CAPTION}>{label}</span>
    {on ? <span className={CAPTION}>Confirmed</span> : <div className="flex items-center gap-2">
      {dated && <label className={`flex items-center gap-2 ${CAPTION}`}>Until when?
        <input type="date" aria-label={`Until when? ${label}`} min={today} value={day} onChange={(e) => setDay(e.target.value)}
          className="well min-h-11 px-2 outline-none text-body" /></label>}
      <Button variant="ghost" size="sm" disabled={busy || (dated && !valid)} aria-label={`Confirm ${label}`}
        onClick={() => onConfirm(dated ? new Date(`${day}T23:59:59.999`).toISOString() : undefined)}>Confirm</Button>
    </div>}
  </div>;
}

function ProfileRow({ profile, instance, legacy, busy, error, onConfirm, onRemove }: {
  profile: ProfileSummary; instance: ProfileInstance | undefined; legacy: boolean; busy: boolean;
  error?: string | null; onConfirm: OnConfirm; onRemove: (profileId: string) => void;
}) {
  const ownItems = profile.items.filter((i) => needsOwnConfirmation(profile, i));
  const hasBlanket = profile.items.some((i) => !needsOwnConfirmation(profile, i));
  const [now] = useState(Date.now);
  const confirmed = new Set((instance?.rules ?? []).filter((r) => r.confirmation === "confirmed"
    && !(r.expiresAt && Date.parse(r.expiresAt) <= now)).map((r) => r.facet));
  const heading = useFocusAfterSave(busy);
  return <section className="surface flex flex-col gap-2 p-4">
    <div className="flex items-start justify-between gap-3">
      <h3 ref={heading} tabIndex={-1} className={`m-0 outline-none ${LABEL} font-medium`}>{profile.label}</h3>
      {instance
        ? <div className="flex items-center gap-3"><span className={CAPTION}>Added</span>
            {legacy ? <span className={CAPTION}>Set in your preferences</span>
              : <Button variant="ghost" size="sm" disabled={busy} onClick={() => onRemove(profile.id)}>Remove</Button>}</div>
        : hasBlanket && <Button size="sm" disabled={busy} onClick={() => onConfirm(profile.id, blanketConfirmations(profile))}>Add to my profile</Button>}
    </div>
    {profile.do.length > 0 && <p className={`m-0 ${CAPTION}`}>{`Do: ${profile.do.slice(0, 2).join(" ")}`}</p>}
    {profile.dont.length > 0 && <p className={`m-0 ${CAPTION}`}>{`Don’t: ${profile.dont.slice(0, 2).join(" ")}`}</p>}
    {ownItems.length > 0 && <div className="flex flex-col gap-2 border-t border-graphite/20 pt-2">
      <p className={`m-0 ${CAPTION}`}>{ownItems.some(isMedicalItem) ? "Your clinician’s advice comes first." : "Each rule applies only once you confirm it."}</p>
      {ownItems.map((item) => <OwnItem key={item.facet} item={item} dated={PROFILE_TIME_WINDOWS[profile.id] === "expiry"}
        on={confirmed.has(item.facet)} busy={busy}
        onConfirm={(expiresAt) => onConfirm(profile.id, [{ facet: item.facet, confirmed: true, ...(expiresAt ? { expiresAt } : {}) }])} />)}
    </div>}
    {instance && profile.options.length > 0 && <div className="flex flex-wrap gap-2">
      {profile.options.map((opt) => {
        const on = instance.options[opt.id] ?? opt.default;
        return <Pill key={opt.id} active={on} disabled={busy} onClick={() => onConfirm(profile.id, [], { [opt.id]: !on })}>{opt.label}</Pill>;
      })}
    </div>}
    {error && <Notice tone="error" title={error} />}
  </section>;
}

/** Pure props-in/callbacks-out view used directly by unit tests. */
export function DietaryProfilePickerView({
  catalog, instances, legacyProfileIds = [], query, busyId, onQueryChange, onConfirm, onRemove,
  customRules = [], onAddCustomRule, catalogReady = true, rowError = null, catalogError = false, onRetryCatalog, saved = null,
}: {
  catalog: readonly ProfileSummary[]; instances: readonly ProfileInstance[]; legacyProfileIds?: readonly string[];
  query: string; busyId: string | readonly string[] | null; onQueryChange: (query: string) => void;
  onConfirm: OnConfirm; onRemove: (profileId: string) => void; customRules?: readonly CustomRule[];
  onAddCustomRule?: (rule: NewCustomRule) => Promise<boolean>; catalogReady?: boolean;
  rowError?: { profileId: string; message: string } | null; catalogError?: boolean; onRetryCatalog?: () => void;
  saved?: string | null;
}) {
  const byId = new Map(instances.map((i) => [i.profileId, i]));
  const results = useMemo(() => catalog.filter((p) => matches(p, query)).slice(0, 8), [catalog, query]);
  return <section id="dietary-profile-picker" className="flex flex-col gap-3">
    <div className="flex flex-col gap-1">
      <h2 className={`m-0 ${LABEL}`}>More dietary profiles</h2>
      <p className={`m-0 ${CAPTION}`}>Search allergies, religious diets, conditions, goals — anything your plan should watch for.</p>
    </div>
    <label className="flex flex-col gap-1">
      <span className="sr-only">Search dietary profiles</span>
      <input id="dietary-profile-search" value={query} onChange={(e) => onQueryChange(e.target.value)}
        placeholder="e.g. halal, peanut allergy, Crohn's" className="well min-h-11 px-3 py-2 outline-none text-body" />
    </label>
    <HalalKosherNote flags={holdingProfileIds(instances, legacyProfileIds)} ask={false} />
    {catalogError && <Notice tone="error" title="Couldn’t load the dietary profiles."
      action={onRetryCatalog ? { label: "Try again", onClick: onRetryCatalog } : undefined}>Check your connection and try again.</Notice>}
    <p role="status" className="sr-only">{saved}</p>
    <p aria-live="polite" className="sr-only">{catalogReady && query.trim().length >= MIN_QUERY
      ? `${results.length || "No"} result${results.length === 1 ? "" : "s"}` : ""}</p>
    {results.length > 0 && <div className="flex flex-col gap-2">
      {results.map((p) => <ProfileRow key={p.id} profile={p} instance={byId.get(p.id)}
        legacy={legacyProfileIds.includes(p.id)} busy={[busyId].flat().includes(p.id)}
        error={rowError?.profileId === p.id ? rowError.message : null} onConfirm={onConfirm} onRemove={onRemove} />)}
    </div>}
    {onAddCustomRule && <CustomRuleComposer suggestion={query}
      noMatch={catalogReady && query.trim().length >= MIN_QUERY && results.length === 0} rules={customRules} onAdd={onAddCustomRule} />}
  </section>;
}

export default function DietaryProfilePicker({ onRulesChanged, onWriteState }: {
  onRulesChanged?: () => void; onWriteState?: (state: { pending: boolean; error: string | null }) => void;
} = {}) {
  const [handle, setHandle] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [catalog, setCatalog] = useState<readonly ProfileSummary[]>([]); const [instances, setInstances] = useState<readonly ProfileInstance[]>([]);
  const [legacyProfileIds, setLegacyProfileIds] = useState<readonly string[]>([]); const [query, setQuery] = useState("");
  const [busyIds, setBusyIds] = useState<readonly string[]>([]); const [customRules, setCustomRules] = useState<readonly CustomRule[]>([]);
  const [catalogReady, setCatalogReady] = useState(false); const [catalogError, setCatalogError] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0); const [rowError, setRowError] = useState<{ profileId: string; message: string } | null>(null);
  const [saved, setSaved] = useState<string | null>(null); const [customPending, setCustomPending] = useState(false); const [customError, setCustomError] = useState<string | null>(null);
  const failure = rowError?.message ?? customError; const lastFailure = useRef<string | null>(null); const writeStateRef = useRef(onWriteState);
  useEffect(() => { onWriteState?.({ pending: busyIds.length > 0 || customPending, error: failure }); }, [onWriteState, busyIds, customPending, failure]);
  useEffect(() => { lastFailure.current = failure; writeStateRef.current = onWriteState; });
  useEffect(() => () => writeStateRef.current?.({ pending: false, error: lastFailure.current }), []);
  useEffect(() => onAccountReady((h) => setHandle(h)), []);
  useEffect(() => {
    if (handle === null) return;
    let live = true;
    fetchProfileInstances(handle).then((res) => {
      if (!live) return;
      setCatalog(res.catalog); setInstances(res.instances); setLegacyProfileIds(res.legacyProfileIds ?? []); setCatalogReady(true);
    }).catch(() => { if (live) setCatalogError(true); });
    loadConstraints({ account: handle }).then((l) => { if (live && l) setCustomRules(l.profile.custom_rules ?? []); }).catch(() => {});
    return () => { live = false; };
  }, [handle, catalogAttempt]);

  async function handleAddCustomRule(rule: NewCustomRule): Promise<boolean> {
    if (handle === null) return false;
    setCustomPending(true); setCustomError(null); setSaved(null);
    let ok = false;
    try {
      const loaded = await loadConstraints({ account: handle });
      if (loaded) {
        const existing = loaded.profile.custom_rules ?? []; setCustomRules(existing);
        const next = [...existing, { id: crypto.randomUUID(), ...rule }];
        const res = await saveConstraints({ baseRev: loaded.rev, customRules: next }, loaded.rev, { account: handle });
        if (res.status === "conflict") setCustomRules(res.profile.custom_rules ?? []);
        if (res.status === "ok") { setCustomRules(res.profile.custom_rules ?? next); onRulesChanged?.(); ok = true; }
      }
    } catch { ok = false; }
    setCustomPending(false);
    if (ok) setSaved(`${rule.text} added.`); else setCustomError(SAVE_ERROR);
    return ok;
  }
  async function runRowAction(profileId: string, errorMessage: string, fn: (h: AccountHandle) => Promise<string>) {
    if (handle === null) return;
    setBusyIds((cur) => [...cur, profileId]); setRowError(null); setSaved(null);
    const label = catalog.find((p) => p.id === profileId)?.label ?? "Profile";
    try { setSaved(`${label}: ${await fn(handle)}.`); onRulesChanged?.(); } catch { setRowError({ profileId, message: errorMessage }); } finally { setBusyIds((cur) => cur.filter((id) => id !== profileId)); }
  }
  if (handle === null) return null;
  return <DietaryProfilePickerView catalog={catalog} instances={instances} legacyProfileIds={legacyProfileIds} query={query}
    customRules={customRules} catalogReady={catalogReady} rowError={rowError} catalogError={catalogError} busyId={busyIds} saved={saved}
    onRetryCatalog={() => { setCatalogError(false); setCatalogAttempt((n) => n + 1); }}
    onAddCustomRule={handleAddCustomRule} onQueryChange={setQuery}
    onConfirm={(id, c, o) => {
      if (c.length === 0 && !o) return;
      const profile = catalog.find((p) => p.id === id);
      const item = profile?.items.find((i) => i.facet === c[0]?.facet && needsOwnConfirmation(profile, i));
      void runRowAction(id, SAVE_ERROR, async (h) => {
        const inst = await confirmProfileInstance(h, id, c, o);
        setInstances((cur) => [...cur.filter((i) => i.profileId !== id), inst]);
        if (!item) return c.length > 0 ? "added to your profile" : "choice saved";
        // A rule with a time window stays unconfirmed until it has its date.
        const active = inst.rules.some((r) => r.facet === item.facet && r.confirmation === "confirmed");
        return `${itemLabel(item)} rule ${active ? "confirmed" : "saved, but not active yet"}`;
      });
    }}
    onRemove={(id) => void runRowAction(id, REMOVE_ERROR, async (h) => {
      await removeProfileInstance(h, id); setInstances((cur) => cur.filter((i) => i.profileId !== id));
      return "removed";
    })} />;
}

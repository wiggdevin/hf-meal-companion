"use client";
import { useEffect, useRef, useState } from "react";
import { MapPin, Trash2 } from "lucide-react";
import NearbyLunchResults from "@/components/shopping/NearbyLunchResults";
import { ChipGroup, useBusyError } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import type { SavedAreaDraft, ShoppingAreaKind, ShoppingSavedArea } from "@/lib/shopping/areas";
import { deleteSavedAreaClient, listSavedAreasClient, saveAreaClient,
  searchNearbyLunchClient } from "@/lib/shopping/areas-handoff-client";
import type { NearbyLunchRequest, NearbyLunchResponse } from "@/lib/shopping/nearby-lunch";

export type NearbyLunchPorts = {
  listAreas: () => Promise<ShoppingSavedArea[]>; saveArea: (d: SavedAreaDraft) => Promise<ShoppingSavedArea>;
  deleteArea: (t: { id?: string; kind?: ShoppingAreaKind }) => Promise<void>;
  searchLunch: (req: NearbyLunchRequest) => Promise<NearbyLunchResponse>;
};
const DEFAULT_PORTS: NearbyLunchPorts = {
  listAreas: listSavedAreasClient, saveArea: saveAreaClient, deleteArea: deleteSavedAreaClient, searchLunch: searchNearbyLunchClient,
};

/** Nearby lunch search with separate saved home and temporary travel areas. */
export default function NearbyLunchPanel({ ports = DEFAULT_PORTS, initialLocationDenied = false }: {
  ports?: NearbyLunchPorts; initialLocationDenied?: boolean;
}) {
  const [areas, setAreas] = useState<ShoppingSavedArea[]>([]);
  const [kind, setKind] = useState<ShoppingAreaKind>("travel");
  const [label, setLabel] = useState(""); const [query, setQuery] = useState("");
  const [budgetText, setBudgetText] = useState(""); const [denied, setDenied] = useState(initialLocationDenied);
  const [result, setResult] = useState<NearbyLunchResponse | null>(null);
  const { busy, error, setError, run } = useBusyError();
  /** An id per area until its save is answered: a retry after a lost answer then writes it again, not a second one. */
  const unanswered = useRef(new Map<string, string>());

  useEffect(() => {
    let live = true; void ports.listAreas().then((r) => live && setAreas(r)).catch(() => undefined);
    return () => { live = false; };
  }, [ports]);
  const maxUsd = () => {
    const v = Number(budgetText.trim());
    return budgetText.trim() && Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
  };
  const search = (req: NearbyLunchRequest, fb = "Could not check nearby lunch options right now.") =>
    void run(async () => setResult(await ports.searchLunch(req)), fb);
  const runSearch = (o?: { query: string; kind: ShoppingAreaKind; label: string }) => {
    const q = (o?.query ?? query).trim();
    search({ locationPermission: o ? "manual" : denied ? "denied" : "manual", areaQuery: q || null,
      areaKind: o?.kind ?? (q ? kind : "manual"), areaLabel: o?.label ?? (label.trim() || q || null), maxBudgetUsd: maxUsd() });
  };
  const save = () => {
    const q = query.trim(); if (!q) { setError("Enter a ZIP code, neighborhood, or city first."); return; }
    void run(async () => {
      const key = `${kind}:${q}`, id = unanswered.current.get(key) ?? crypto.randomUUID(); unanswered.current.set(key, id);
      const saved = await ports.saveArea({ id, kind, query: q, label: label.trim() || `${kind === "home" ? "Home" : "Travel"} (${q})` });
      unanswered.current.delete(key); setAreas((cur) => [saved, ...cur.filter((r) => r.id !== saved.id)]); setLabel("");
    }, "Could not save this area.");
  };
  const remove = (t: { id?: string; kind?: ShoppingAreaKind }) => void run(async () => {
    await ports.deleteArea(t); setAreas((cur) => cur.filter((r) => t.id ? r.id !== t.id : r.kind !== t.kind));
  }, "Could not erase that area.");
  const locate = () => {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) { setDenied(true); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => { setDenied(false); search({ locationPermission: "granted", areaKind: "manual", areaLabel: "Current area",
        lat: p.coords.latitude, lng: p.coords.longitude, maxBudgetUsd: maxUsd() }, "Nearby lunch lookup failed."); },
      () => setDenied(true), { timeout: 6000, maximumAge: 60_000 });
  };
  const section = (k: ShoppingAreaKind) => {
    const list = areas.filter((a) => a.kind === k); if (!list.length) return null;
    return <div key={k} className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-overline uppercase text-muted">{k === "home" ? "Saved home areas" : "Temporary travel areas"}</span>
        <Button variant="danger" size="sm" disabled={busy} onClick={() => remove({ kind: k })}>Erase {k} areas</Button>
      </div>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">{list.map((a) => <li key={a.id} className="flex items-center gap-1">
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => {
          setQuery(a.query); setKind(k); runSearch({ query: a.query, kind: k, label: a.label });
        }}>{a.label}</Button>
        <Button variant="danger" shape="circle" size="sm" aria-label={`Remove ${a.label}`} disabled={busy}
          onClick={() => remove({ id: a.id })}><Trash2 size={14} aria-hidden="true" /></Button>
      </li>)}</ul>
    </div>;
  };

  return <CardFrame as="section" size="md" title="Nearby lunch & areas" titleAs="h2"><div className="mt-2 flex flex-col gap-3">
    <p className="m-0 text-caption text-muted">Keep saved home areas separate from temporary travel areas. Erase either anytime.</p>
    {denied && <Notice tone="info" title="Location access is off.">
      Enter a ZIP code, neighborhood, or choose a saved area below instead.</Notice>}
    {error && <Notice tone="error" title={error} />}
    <ChipGroup label="Area type" selected={(k) => kind === k} onPick={setKind}
      options={[{ value: "home", label: "Home area" }, { value: "travel", label: "Temporary travel area" }]} />
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Field id="nearby-lunch-area" label="ZIP code or neighborhood" placeholder="e.g. 94107 or Downtown" value={query}
        onChange={(e) => { setQuery(e.target.value); setError(null); }} />
      <Field id="nearby-lunch-budget" label="Max lunch budget (optional, USD)" inputMode="decimal" placeholder="e.g. 15"
        value={budgetText} onChange={(e) => setBudgetText(e.target.value)} />
    </div>
    <Field id="nearby-lunch-label" label="Area label (optional, when saving)" value={label}
      placeholder={kind === "home" ? "e.g. Home" : "e.g. Denver work trip"} onChange={(e) => setLabel(e.target.value)} />
    <div className="flex flex-wrap gap-2">
      <Button variant="primary" size="md" disabled={busy} onClick={() => runSearch()}>Check nearby lunch</Button>
      <Button variant="secondary" size="md" disabled={busy} onClick={save}>Save {kind} area</Button>
      <Button variant="tertiary" size="md" disabled={busy} leading={<MapPin size={16} aria-hidden="true" />}
        onClick={locate}>Use current location</Button>
    </div>
    {areas.length > 0 && <div className="flex flex-col gap-2 border-t border-hairline pt-2">{section("home")}{section("travel")}</div>}
    {result && <NearbyLunchResults result={result} />}
  </div></CardFrame>;
}

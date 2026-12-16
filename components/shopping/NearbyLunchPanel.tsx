"use client";

import { useEffect, useState } from "react";
import { MapPin, Trash2 } from "lucide-react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import NearbyLunchResults from "@/components/shopping/NearbyLunchResults";
import type { SavedAreaDraft, ShoppingAreaKind, ShoppingSavedArea } from "@/lib/shopping/areas";
import {
  deleteSavedAreaClient,
  listSavedAreasClient,
  saveAreaClient,
  searchNearbyLunchClient,
} from "@/lib/shopping/areas-handoff-client";
import type { NearbyLunchRequest, NearbyLunchResponse } from "@/lib/shopping/nearby-lunch";

export type NearbyLunchPorts = {
  listAreas: () => Promise<ShoppingSavedArea[]>;
  saveArea: (draft: SavedAreaDraft) => Promise<ShoppingSavedArea>;
  deleteArea: (target: { id?: string; kind?: ShoppingAreaKind }) => Promise<void>;
  searchLunch: (req: NearbyLunchRequest) => Promise<NearbyLunchResponse>;
};

const DEFAULT_PORTS: NearbyLunchPorts = {
  listAreas: () => listSavedAreasClient(),
  saveArea: (draft) => saveAreaClient(draft),
  deleteArea: (target) => deleteSavedAreaClient(target),
  searchLunch: (req) => searchNearbyLunchClient(req),
};

/**
 * Nearby lunch & home/travel area fallback panel (JADOS 04a / A4).
 *
 * - Separates saved home areas from temporary travel areas with independent revoke/erase.
 * - Handles denied browser location gracefully via manual ZIP / neighborhood entry.
 * - Displays dietary uncertainty, source attribution, and never invents restaurant prices.
 */
export default function NearbyLunchPanel({
  ports = DEFAULT_PORTS,
  initialLocationDenied = false,
}: {
  ports?: NearbyLunchPorts;
  initialLocationDenied?: boolean;
}) {
  const [areas, setAreas] = useState<ShoppingSavedArea[]>([]);
  const [areaKind, setAreaKind] = useState<ShoppingAreaKind>("travel");
  const [areaLabel, setAreaLabel] = useState("");
  const [areaQuery, setAreaQuery] = useState("");
  const [budgetText, setBudgetText] = useState("");
  const [locationDenied, setLocationDenied] = useState(initialLocationDenied);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<NearbyLunchResponse | null>(null);

  useEffect(() => {
    let live = true;
    void ports
      .listAreas()
      .then((rows) => {
        if (live) setAreas(rows);
      })
      .catch(() => {
        // Saved areas are optional; manual ZIP entry always remains usable.
      });
    return () => {
      live = false;
    };
  }, [ports]);

  function parsedBudget(): number | null {
    const trimmed = budgetText.trim();
    if (!trimmed) return null;
    const value = Number(trimmed);
    return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
  }

  async function runSearch(override?: {
    query: string;
    kind: "home" | "travel" | "manual";
    label?: string;
    permission?: "granted" | "denied" | "manual";
  }) {
    const query = (override?.query ?? areaQuery).trim();
    setBusy(true);
    setError(null);
    try {
      const response = await ports.searchLunch({
        locationPermission: override?.permission ?? (locationDenied ? "denied" : "manual"),
        areaQuery: query || null,
        areaKind: override?.kind ?? (query ? areaKind : "manual"),
        areaLabel: override?.label ?? (areaLabel.trim() || query || null),
        maxBudgetUsd: parsedBudget(),
      });
      setResult(response);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not check nearby lunch options right now.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveArea() {
    const query = areaQuery.trim();
    if (!query) {
      setError("Enter a ZIP code, neighborhood, or city first.");
      return;
    }
    const label = areaLabel.trim() || (areaKind === "home" ? `Home (${query})` : `Travel (${query})`);
    setBusy(true);
    setError(null);
    try {
      const saved = await ports.saveArea({ kind: areaKind, label, query });
      setAreas((current) => [saved, ...current.filter((row) => row.id !== saved.id)]);
      setAreaLabel("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this area.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteArea(target: { id?: string; kind?: ShoppingAreaKind }) {
    setBusy(true);
    setError(null);
    try {
      await ports.deleteArea(target);
      setAreas((current) =>
        target.id
          ? current.filter((row) => row.id !== target.id)
          : current.filter((row) => row.kind !== target.kind),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not erase that area.");
    } finally {
      setBusy(false);
    }
  }

  function requestDeviceLocation() {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationDenied(true);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocationDenied(false);
        setBusy(true);
        void ports
          .searchLunch({
            locationPermission: "granted",
            areaKind: "manual",
            areaLabel: "Current area",
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            maxBudgetUsd: parsedBudget(),
          })
          .then(setResult)
          .catch((cause) => setError(cause instanceof Error ? cause.message : "Nearby lunch lookup failed."))
          .finally(() => setBusy(false));
      },
      () => {
        setLocationDenied(true);
      },
      { timeout: 6000, maximumAge: 60_000 },
    );
  }

  const homeAreas = areas.filter((a) => a.kind === "home");
  const travelAreas = areas.filter((a) => a.kind === "travel");

  return (
    <CardFrame as="section" size="md" title="Nearby lunch & areas" titleAs="h2">
      <div className="mt-2 flex flex-col gap-3">
        <p className="m-0 text-caption text-muted">
          Keep saved home areas separate from temporary travel areas. Erase either anytime.
        </p>

        {locationDenied && (
          <Notice tone="info" title="Location access is off.">
            Enter a ZIP code, neighborhood, or choose a saved area below instead.
          </Notice>
        )}

        {error && <Notice tone="error" title={error} />}

        <div className="pill-in flex flex-wrap gap-1" role="group" aria-label="Area type">
          <Chip selected={areaKind === "home"} onClick={() => setAreaKind("home")}>
            Home area
          </Chip>
          <Chip selected={areaKind === "travel"} onClick={() => setAreaKind("travel")}>
            Temporary travel area
          </Chip>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field
            id="nearby-lunch-area"
            label="ZIP code or neighborhood"
            placeholder="e.g. 94107 or Downtown"
            value={areaQuery}
            onChange={(event) => {
              setAreaQuery(event.target.value);
              setError(null);
            }}
          />
          <Field
            id="nearby-lunch-budget"
            label="Max lunch budget (optional, USD)"
            inputMode="decimal"
            placeholder="e.g. 15"
            value={budgetText}
            onChange={(event) => setBudgetText(event.target.value)}
          />
        </div>

        <Field
          id="nearby-lunch-label"
          label="Area label (optional, when saving)"
          placeholder={areaKind === "home" ? "e.g. Home" : "e.g. Denver work trip"}
          value={areaLabel}
          onChange={(event) => setAreaLabel(event.target.value)}
        />

        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            size="md"
            disabled={busy}
            onClick={() => void runSearch()}
          >
            Check nearby lunch
          </Button>
          <Button
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={() => void handleSaveArea()}
          >
            Save {areaKind === "home" ? "home" : "travel"} area
          </Button>
          <Button
            variant="tertiary"
            size="md"
            disabled={busy}
            leading={<MapPin size={16} aria-hidden="true" />}
            onClick={requestDeviceLocation}
          >
            Use current location
          </Button>
        </div>

        {(homeAreas.length > 0 || travelAreas.length > 0) && (
          <div className="flex flex-col gap-2 border-t border-hairline pt-2">
            {homeAreas.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-overline uppercase text-muted">Saved home areas</span>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleDeleteArea({ kind: "home" })}
                  >
                    Erase home areas
                  </Button>
                </div>
                <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                  {homeAreas.map((area) => (
                    <li key={area.id} className="flex items-center gap-1">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setAreaQuery(area.query);
                          setAreaKind("home");
                          void runSearch({ query: area.query, kind: "home", label: area.label, permission: "manual" });
                        }}
                      >
                        {area.label}
                      </Button>
                      <Button
                        variant="danger"
                        shape="circle"
                        size="sm"
                        aria-label={`Remove ${area.label}`}
                        disabled={busy}
                        onClick={() => void handleDeleteArea({ id: area.id })}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {travelAreas.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-overline uppercase text-muted">Temporary travel areas</span>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleDeleteArea({ kind: "travel" })}
                  >
                    Erase travel areas
                  </Button>
                </div>
                <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                  {travelAreas.map((area) => (
                    <li key={area.id} className="flex items-center gap-1">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setAreaQuery(area.query);
                          setAreaKind("travel");
                          void runSearch({ query: area.query, kind: "travel", label: area.label, permission: "manual" });
                        }}
                      >
                        {area.label}
                      </Button>
                      <Button
                        variant="danger"
                        shape="circle"
                        size="sm"
                        aria-label={`Remove ${area.label}`}
                        disabled={busy}
                        onClick={() => void handleDeleteArea({ id: area.id })}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {result && <NearbyLunchResults result={result} />}
      </div>
    </CardFrame>
  );
}

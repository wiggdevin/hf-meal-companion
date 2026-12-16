"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import ProposalCard from "@/components/ProposalCard";
import { EstimateSection, TargetSection } from "@/components/training/NutritionReviewSections";
import Button from "@/components/ui/Button";
import { CardToneContext } from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import {
  AccountChanged,
  accountFetch,
  accountJson,
  isCurrent,
  onAccountGone,
  type AccountHandle,
} from "@/lib/device/account";
import { loadStore, saveStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { fetchTargetState } from "@/lib/targets/client";
import { settingsWithTargetRevision } from "@/lib/targets/revision";
import {
  nutritionReviewSchema,
  type NutritionReviewData,
} from "@/lib/training/nutrition-review";
import { useOnline } from "@/lib/use-online";

const ENDPOINT = "/api/nutrition/review";

type Scenario = "current" | "partial" | "stale";
type Trouble = "offline" | "busy" | "failed";
type ReviewState =
  | { state: "unread" }
  | { state: "reading" }
  | { state: "ready"; data: NutritionReviewData }
  | { state: "trouble"; trouble: Trouble };

const SCENARIOS: readonly { id: Scenario; label: string; title: string }[] = [
  { id: "current", label: "Current", title: "Current TDEE estimate" },
  { id: "partial", label: "14d food gap", title: "14-day food gap" },
  { id: "stale", label: "28d stale", title: "28 days without logs" },
];

const TROUBLE_COPY: Record<Trouble, { tone: "attention" | "error"; title: string; body: string }> = {
  offline: {
    tone: "attention",
    title: "Nutrition review needs a connection",
    body: "Connect to read your current expenditure estimate and simulations. Nothing was changed.",
  },
  busy: {
    tone: "error",
    title: "Nutrition review is busy right now",
    body: "Wait a moment, then try again.",
  },
  failed: {
    tone: "error",
    title: "Couldn't read nutrition review",
    body: "No stale numbers are shown in its place. Try again in a moment.",
  },
};

function simulationNote(scenario: Exclude<Scenario, "current">): string {
  if (scenario === "partial") {
    return "This view leaves out the last 14 days of food logs. Your saved records stay unchanged.";
  }
  return "This view leaves out the last 28 days of food logs and weigh-ins. Your saved records stay unchanged.";
}

/**
 * On-demand nutrition review showing the account's active target revision, current TDEE estimate,
 * read-only gap simulations (14-day food gap and 28-day stale inputs), and any server-authorized
 * pending proposal. Never caches across accounts or closes.
 */
export default function NutritionReview({ h, initiallyOpen = false }: { h: AccountHandle; initiallyOpen?: boolean }) {
  const here = useSyncExternalStore(onAccountGone, () => isCurrent(h), () => true);
  return here ? <NutritionReviewPanel key={`${h.userId}:${h.epoch}`} h={h} initiallyOpen={initiallyOpen} /> : null;
}

function NutritionReviewPanel({ h, initiallyOpen }: { h: AccountHandle; initiallyOpen: boolean }) {
  const online = useOnline();
  const [open, setOpen] = useState(initiallyOpen);
  const [review, setReview] = useState<ReviewState>({ state: "unread" });
  const [scenario, setScenario] = useState<Scenario>("current");
  const [said, setSaid] = useState("");
  const scenarioGroupId = useId();

  const mounted = useRef(true);
  const reqSeq = useRef(0);
  const ctrlRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      reqSeq.current += 1;
      ctrlRef.current?.abort();
      ctrlRef.current = null;
    };
  }, []);

  const load = useCallback(async (opts?: { loadingNote?: string; doneNote?: string }) => {
    if (!mounted.current || !isCurrent(h)) return;
    ctrlRef.current?.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    const seq = ++reqSeq.current;
    setReview({ state: "reading" });
    setSaid(opts?.loadingNote ?? "");

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (!mounted.current || !isCurrent(h) || seq !== reqSeq.current) return;
      ctrlRef.current = null;
      setReview({ state: "trouble", trouble: "offline" });
      return;
    }

    try {
      const res = await accountFetch(
        h,
        ENDPOINT,
        { cache: "no-store", headers: { accept: "application/json" }, signal: ctrl.signal },
      );
      if (!mounted.current || !isCurrent(h) || seq !== reqSeq.current) return;
      if (!res.ok) {
        setReview({ state: "trouble", trouble: res.status === 429 ? "busy" : "failed" });
        return;
      }
      const body = await accountJson<unknown>(h, res);
      if (!mounted.current || !isCurrent(h) || seq !== reqSeq.current) return;
      const parsed = nutritionReviewSchema.safeParse(body);
      if (!parsed.success) {
        setReview({ state: "trouble", trouble: "failed" });
        return;
      }
      setReview({ state: "ready", data: parsed.data });
      setSaid(opts?.doneNote ?? "");
    } catch (error) {
      if (error instanceof AccountChanged) {
        if (mounted.current && isCurrent(h) && seq === reqSeq.current) {
          setReview({ state: "trouble", trouble: "failed" });
        }
        return;
      }
      if (!mounted.current || !isCurrent(h) || seq !== reqSeq.current) return;
      setReview({ state: "trouble", trouble: "failed" });
    } finally {
      if (ctrlRef.current === ctrl) ctrlRef.current = null;
    }
  }, [h]);

  useEffect(() => {
    if (!initiallyOpen) return;
    let active = true;
    queueMicrotask(() => { if (active) void load(); });
    return () => { active = false; };
  }, [initiallyOpen, load]);

  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next) {
      reqSeq.current += 1;
      ctrlRef.current?.abort();
      ctrlRef.current = null;
      setReview({ state: "unread" });
      setScenario("current");
      setSaid("");
      return;
    }
    setScenario("current");
    void load();
  };

  const handleProposalDecided = async () => {
    if (!mounted.current || !isCurrent(h)) return;
    setScenario("current");
    // ProposalCard also calls us on a conflict. Read the decision that actually won.
    const reread = load({ doneNote: "Review refreshed." });
    try {
      const next = await fetchTargetState(fetch, h);
      if (!isCurrent(h)) return;
      if (next.status === "ready" && next.target.revision) {
        const current = loadStore();
        if (!isCurrent(h)) return;
        saveStore({
          ...current,
          settings: settingsWithTargetRevision(current.settings, next.target.revision),
        });
        window.dispatchEvent(new Event(SYNCED_EVENT));
      }
    } catch (error) {
      if (error instanceof AccountChanged || !isCurrent(h)) return;
    }

    await reread;
  };

  const data = review.state === "ready" ? review.data : null;
  const activeScenario = SCENARIOS.find((s) => s.id === scenario) ?? SCENARIOS[0];
  const activeEstimate = data === null
    ? null
    : scenario === "current"
      ? data.current
      : scenario === "partial"
        ? data.partial
        : data.stale;

  return (
    <Disclosure
      title="Nutrition review"
      heading={2}
      open={open}
      onOpenChange={toggle}
    >
      <CardToneContext.Provider value={{ depth: 0, face: "raised" }}>
        <div className="flex flex-col gap-4">
          <p role="status" className={said === "" ? "sr-only" : "m-0 text-caption text-muted"}>
            {said}
          </p>

          {review.state === "reading" && (
            <p aria-live="polite" className="m-0 text-caption text-muted">
              Reading nutrition review…
            </p>
          )}

          {review.state === "trouble" && (
            <Notice
              tone={TROUBLE_COPY[review.trouble].tone}
              title={TROUBLE_COPY[review.trouble].title}
              action={{ label: "Try again", onClick: () => { void load(); } }}
            >
              {TROUBLE_COPY[review.trouble].body}
            </Notice>
          )}

          {data !== null && (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="m-0 text-caption text-muted">{`As of ${data.date}`}</p>
                <Button variant="ghost" size="sm" onClick={() => { void load(); }}>
                  Refresh
                </Button>
              </div>

              <TargetSection target={data.target} />

              {data.current === null ? (
                <Notice tone="neutral" title="Missing profile — no TDEE estimate yet">
                  Complete your profile to start an expenditure estimate.
                </Notice>
              ) : (
                <>
                  <div className="flex min-w-0 flex-col gap-1">
                    <span id={scenarioGroupId} className="text-caption text-muted">
                      Replay view
                    </span>
                    <div className="pill-in flex gap-1 p-1" role="group" aria-labelledby={scenarioGroupId}>
                      {SCENARIOS.map((item) => (
                        <Chip
                          key={item.id}
                          selected={scenario === item.id}
                          onClick={() => setScenario(item.id)}
                        >
                          {item.label}
                        </Chip>
                      ))}
                    </div>
                  </div>

                  {scenario !== "current" && (
                    <Notice tone="info" title="Read-only simulation">
                      {simulationNote(scenario)}
                    </Notice>
                  )}

                  {activeEstimate === null ? (
                    <Notice tone="neutral" title="Missing profile">
                      No estimate is available for this replay view.
                    </Notice>
                  ) : (
                    <EstimateSection
                      title={activeScenario.title}
                      estimate={activeEstimate}
                      simulation={scenario !== "current"}
                      current={data.current}
                    />
                  )}

                  {scenario === "current" && data.current.qualifiedDays === 0 && data.current.weighInCount === 0 && (
                    <Notice tone="neutral" title="No 28-day logs yet">
                      Log meals and weigh-ins over the next few weeks to build a 28-day expenditure estimate.
                    </Notice>
                  )}

                  {scenario === "current" && data.proposal !== null && data.proposal.status === "pending" && (
                    <section aria-label="Pending target proposal" className="flex flex-col gap-2">
                      <p className="m-0 text-caption font-medium text-charcoal">Pending target proposal</p>
                      <ProposalCard
                        proposal={data.proposal}
                        offline={!online}
                        onDecided={() => { void handleProposalDecided(); }}
                      />
                    </section>
                  )}

                  {scenario === "current" && data.proposal === null && (
                    <p className="m-0 text-caption text-muted">
                      No pending target proposal.
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </CardToneContext.Provider>
    </Disclosure>
  );
}

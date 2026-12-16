"use client";

import CardFrame from "@/components/ui/CardFrame";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import Tag, { type TagTone } from "@/components/ui/Tag";
import type { Estimate, NutritionReviewData } from "@/lib/training/nutrition-review";

const STATUS_META: Record<Estimate["status"], { label: string; tone: TagTone; summary: string }> = {
  estimating: {
    label: "Current estimate",
    tone: "sage",
    summary: "The estimate uses the food and weight history shown here.",
  },
  held: {
    label: "Held",
    tone: "yellow",
    summary:
      "The estimate stays at its last value until there are enough recent logs.",
  },
  burn_in: {
    label: "Learning",
    tone: "neutral",
    summary:
      "More days of food logs and weigh-ins will help refine the estimate.",
  },
  blocked: {
    label: "Blocked",
    tone: "red",
    summary: "Estimates and proposals are paused for a safety or data check.",
  },
};

function fmtKcal(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function rangeText(estimate: Estimate): string {
  if (estimate.low !== null && estimate.high !== null && estimate.low > 0 && estimate.low < estimate.high) {
    return `${fmtKcal(estimate.low)}–${fmtKcal(estimate.high)} kcal/day`;
  }
  return "—";
}

export function TargetSection({ target }: { target: NutritionReviewData["target"] }) {
  if (target === null) {
    return (
      <Notice tone="neutral" title="No active target revision">
        Missing profile — training and rest day calorie targets are not set yet.
      </Notice>
    );
  }
  return (
    <CardFrame
      as="section"
      size="sm"
      titleAs="h3"
      title="Active target"
      aside={<Tag tone="olive">{`Rev ${target.rev}`}</Tag>}
    >
      <dl className="m-0 grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-0.5">
          <dt className="text-tiny text-muted">Training days</dt>
          <dd className="m-0 numeral text-numeral-md text-charcoal">
            <KcalText text={`${fmtKcal(target.training)} kcal`} />
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-tiny text-muted">Rest days</dt>
          <dd className="m-0 numeral text-numeral-md text-charcoal">
            <KcalText text={`${fmtKcal(target.rest)} kcal`} />
          </dd>
        </div>
      </dl>
      <p className="m-0 text-tiny text-muted">
        Only approving a proposal changes your targets here.
      </p>
    </CardFrame>
  );
}

export function EstimateSection({
  title,
  estimate,
  simulation,
  current,
}: {
  title: string;
  estimate: Estimate;
  simulation: boolean;
  current: Estimate;
}) {
  const status = STATUS_META[estimate.status];
  const quiet = estimate.status === "held" || estimate.status === "blocked" || estimate.status === "burn_in";
  const dataPct = Math.round(estimate.dataWeight * 100);
  const range = rangeText(estimate);

  return (
    <CardFrame
      as="section"
      size="sm"
      titleAs="h3"
      title={title}
      aside={<Tag tone={status.tone}>{simulation && estimate.status === "estimating" ? "Estimating" : status.label}</Tag>}
    >
      <div className="flex flex-col gap-1">
        <p className="m-0 flex flex-wrap items-baseline gap-x-2">
          {estimate.kcal !== null ? (
            <>
              <span className={`numeral text-numeral-md ${quiet ? "text-graphite" : "text-charcoal"}`}>
                {quiet ? `${fmtKcal(estimate.kcal)} kcal` : <KcalText text={`${fmtKcal(estimate.kcal)} kcal`} />}
              </span>
              <span className="text-tiny text-muted">/ day</span>
            </>
          ) : (
            <>
              <span className="numeral text-numeral-md text-graphite">—</span>
              <span className="text-caption text-muted">No learned TDEE yet</span>
            </>
          )}
        </p>
        {range !== "—" && <p className="m-0 text-caption text-graphite">{`Estimated range ${range}`}</p>}
      </div>

      <p className="m-0 text-caption text-graphite">{status.summary}</p>

      {simulation && (
        <p className="m-0 text-tiny text-muted">
          {`With all logs, ${current.kcal !== null ? fmtKcal(current.kcal) + " kcal/day" : "no estimate yet"}.`}
        </p>
      )}

      {estimate.status === "estimating" && (
        <p className="m-0 text-caption font-medium text-charcoal">
          {`${dataPct}% from logs · ${100 - dataPct}% from profile`}
        </p>
      )}

      <div className="flex flex-col gap-1.5 border-t border-hairline pt-2">
        <p className="m-0 text-caption font-medium text-charcoal">Last 28 days</p>
        <dl className="m-0 grid grid-cols-3 gap-2">
          <div className="flex flex-col gap-0.5">
            <dt className="text-tiny text-muted">Counted days</dt>
            <dd className="m-0 text-caption font-medium text-charcoal tabular-nums">
              {`${estimate.qualifiedDays} / 28`}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-tiny text-muted">Weigh-ins</dt>
            <dd className="m-0 text-caption font-medium text-charcoal tabular-nums">
              {`${estimate.weighInCount} / 28`}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-tiny text-muted">Missing intake</dt>
            <dd className="m-0 text-caption font-medium text-charcoal tabular-nums">
              {`${estimate.missingIntake} / 28`}
            </dd>
          </div>
        </dl>
        <p className="m-0 text-tiny text-muted">
          Missing intake days are treated as unknown, never as 0 kcal.
        </p>
      </div>

      {estimate.reason && (
        <p className="m-0 border-t border-hairline pt-2 text-caption text-graphite">
          {sentence(estimate.reason)}
        </p>
      )}
    </CardFrame>
  );
}

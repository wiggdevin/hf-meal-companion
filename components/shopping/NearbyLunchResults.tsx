"use client";

import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import type { NearbyLunchResponse } from "@/lib/shopping/nearby-lunch";

/**
 * Renders nearby lunch search results with honest source attribution, dietary uncertainty,
 * questions to ask the venue, and never-invented pricing (JADOS 04a / A4).
 */
export default function NearbyLunchResults({ result }: { result: NearbyLunchResponse }) {
  return (
    <div className="flex flex-col gap-2 border-t border-hairline pt-2" aria-live="polite">
      <Notice
        tone={result.status === "ready" && result.eligible.length > 0 ? "success" : "neutral"}
        title={result.notice}
      >
        Source: {result.sourceAttribution}
      </Notice>

      {result.eligible.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Eligible nearby lunch options">
          {result.eligible.map((item) => (
            <CardFrame key={item.id} as="li" size="sm" level="inset">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="m-0 text-body font-semibold text-charcoal">{item.itemName}</p>
                  <p className="m-0 text-caption text-muted">{item.venueName}</p>
                </div>
                <Tag tone="sage">
                  {item.priceUsd !== null ? `$${item.priceUsd.toFixed(2)}` : "Price unavailable"}
                </Tag>
              </div>
              {item.uncertainties.length > 0 && (
                <p className="m-0 mt-1 text-tiny text-graphite">{item.uncertainties.join(" ")}</p>
              )}
              <p className="m-0 mt-1 text-tiny text-muted">Source: {item.sourceAttribution}</p>
            </CardFrame>
          ))}
        </ul>
      )}

      {result.needsVerification.length > 0 && (
        <Disclosure variant="row" title="Needs dietary verification" count={result.needsVerification.length}>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {result.needsVerification.map((item) => (
              <li key={item.id} className="border-t border-hairline pt-2 text-caption text-charcoal">
                <p className="m-0 font-semibold">
                  {item.itemName} · {item.venueName}
                </p>
                <p className="m-0 text-tiny text-muted">{item.uncertainties.join(" ")}</p>
                {item.questionToAsk && (
                  <p className="m-0 mt-1 text-tiny text-graphite">{item.questionToAsk}</p>
                )}
                <p className="m-0 mt-0.5 text-tiny text-muted">Source: {item.sourceAttribution}</p>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}

      {result.excluded.length > 0 && (
        <Disclosure variant="row" title="Excluded by rules or availability" count={result.excluded.length}>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-tiny text-muted">
            {result.excluded.map((item) => (
              <li key={item.id}>
                <span className="font-medium text-graphite">{item.itemName}</span> ({item.venueName}) —{" "}
                {item.blockedReason ?? "Unavailable"}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}

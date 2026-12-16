/**
 * Local-only SVG trace of a workout route. Draws one `<path>` stroke per recorded segment so a pause
 * breaks the line rather than bridging across it. Fits all segments proportionally inside the viewBox
 * with no map tiles, no network calls, and no raw latitude/longitude numbers in text or markup.
 */

import {
  projectTraceSegments,
  TRACE_HEIGHT,
  TRACE_PAD,
  TRACE_WIDTH,
  type TracePoint,
} from "@/lib/training/route-projection";

export type RoutePoint = TracePoint;

export type RouteTraceProps = {
  segments: readonly (readonly RoutePoint[])[];
  /** Accessible description of the route (must not include coordinates). */
  label?: string;
  /** Layout only: never colour. */
  className?: string;
};

export const ROUTE_TRACE_WIDTH = TRACE_WIDTH;
export const ROUTE_TRACE_HEIGHT = TRACE_HEIGHT;
export const ROUTE_TRACE_PAD = TRACE_PAD;
export const projectRouteSegments = projectTraceSegments;

export default function RouteTrace({ segments, label, className = "" }: RouteTraceProps) {
  const paths = projectRouteSegments(segments);
  const accessibleLabel = label ?? (
    paths.length === 0
      ? "Empty route trace"
      : `Route trace, ${paths.length} ${paths.length === 1 ? "segment" : "segments"}`
  );

  return (
    <svg
      viewBox={`0 0 ${ROUTE_TRACE_WIDTH} ${ROUTE_TRACE_HEIGHT}`}
      role="img"
      aria-label={accessibleLabel}
      className={`block h-auto w-full text-charcoal ${className}`.trim()}
      fill="none"
    >
      {paths.map((d, index) => (
        <path
          key={index}
          data-segment={index}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

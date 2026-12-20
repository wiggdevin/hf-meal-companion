/** Local-only SVG route trace: one `<path>` per segment so pauses break the line; no map tiles or coordinates in markup. */
import { projectTraceSegments, TRACE_HEIGHT, TRACE_PAD, TRACE_WIDTH, type TracePoint } from "@/lib/training/route-projection";
import { plural, TraceSvg } from "./ui";

export type RoutePoint = TracePoint;
export type RouteTraceProps = { segments: readonly (readonly RoutePoint[])[]; label?: string; className?: string };
export const ROUTE_TRACE_WIDTH = TRACE_WIDTH;
export const ROUTE_TRACE_HEIGHT = TRACE_HEIGHT;
export const ROUTE_TRACE_PAD = TRACE_PAD;
export const projectRouteSegments = projectTraceSegments;

export default function RouteTrace({ segments, label, className = "" }: RouteTraceProps) {
  const paths = projectRouteSegments(segments);
  const ariaLabel = label ?? (paths.length === 0 ? "Empty route trace" : `Route trace, ${plural(paths.length, "segment")}`);
  return <TraceSvg paths={paths} width={ROUTE_TRACE_WIDTH} height={ROUTE_TRACE_HEIGHT} label={ariaLabel} className={className} />;
}

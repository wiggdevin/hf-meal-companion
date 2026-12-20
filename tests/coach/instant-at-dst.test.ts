// A166: instantAt DST gap ("compatible" +1 h) and repeated fall-back (earlier instant).
import { expect, it } from "vitest";
import { instantAt } from "@/lib/coach/apply-shared";

it.each([
  ["2026-03-08", "02:30", "America/Los_Angeles", "2026-03-08T10:30:00.000Z"],
  ["2026-09-27", "02:30", "Pacific/Auckland", "2026-09-26T14:30:00.000Z"],
  ["2026-03-08", "01:30", "America/Los_Angeles", "2026-03-08T09:30:00.000Z"],
  ["2026-03-08", "03:30", "America/Los_Angeles", "2026-03-08T10:30:00.000Z"],
  ["2026-11-01", "01:30", "America/Los_Angeles", "2026-11-01T08:30:00.000Z"],
  ["2026-10-10", "12:00", "America/Denver", "2026-10-10T18:00:00.000Z"],
  ["2026-10-10", "12:00", "Not/AZone", undefined],
])("instantAt(%s, %s, %s) -> %s", (d, t, tz, expected) => expect(instantAt(d, t, tz)?.toISOString()).toBe(expected));

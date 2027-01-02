import { expect, it } from "vitest";
import { SAMPLE_TYPES } from "@/lib/health/contract";
import { signalTypes } from "@/lib/health/ring-signals";
import { HAS_PG, startTempPg } from "./_pg-harness";

const up = "20270226093000_ring_signals.sql";
const down = "supabase/migrations/down/20270226093000_ring_signals.down.sql";

it.skipIf(!HAS_PG)("keeps existing data, admits every canonical signal and refuses a lossy rollback", () => {
  const db = startTempPg("jados-signals-");
  try {
    db.must("create table health_samples(type text not null constraint health_samples_type_ck check(type='body_mass')); insert into health_samples values ('body_mass')");
    db.mustApply(up);
    for (const key of [...SAMPLE_TYPES, ...Object.values(signalTypes).map(([type]) => type)]) {
      db.must("insert into health_samples values ('" + key + "')");
    }
    expect(db.sql("insert into health_samples values ('unknown')").ok).toBe(false);
    expect(db.applyFile(down).ok).toBe(false);
    expect(db.must("select count(*) from health_samples where type = 'sleep_score'")).toBe("1");
    db.must("delete from health_samples where type != 'body_mass'");
    db.mustApply(down);
    expect(db.sql("insert into health_samples values ('sleep_score')").ok).toBe(false);
    expect(db.must("select count(*) from health_samples")).toBe("2");
  } finally { db.stop(); }
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { psqlEnv } from "./helpers";

describe("catalog psql helper", () => {
  it("passes the database URL through libpq env vars and never argv", () => {
    expect(psqlEnv("postgresql://postgres:s%40cret@db.local:54322/postgres?sslmode=disable", {})).toMatchObject({
      PGHOST: "db.local", PGPORT: "54322", PGUSER: "postgres", PGPASSWORD: "s@cret", PGDATABASE: "postgres", PGSSLMODE: "disable",
    });
    const call = readFileSync(new URL("./helpers.ts", import.meta.url), "utf8").match(/execFileSync\("psql", \[([^\]]*)\]/)?.[1] ?? "";
    expect(call).not.toContain("BRANCH_DB_URL");
  });
});

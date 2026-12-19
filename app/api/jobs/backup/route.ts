/** GET|POST /api/jobs/backup — nightly streamed JSON dump of user tables into private Storage bucket 'backups'. */
import { randomUUID } from "node:crypto";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import {
  START, byteStream, manifestPath, manifestText, parseCursor, partPath, partText, serializeCursor,
  type BackupCursor,
} from "@/lib/server/backup-dump";
import { BUDGET_MS, HARD_STOP_MS, claimPass, savePass, savePassConfirmed, utcDate } from "@/lib/server/job-cursor";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, beforeHardStop, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const JOB = "backup";
const BUCKET = "backups";
type Db = ReturnType<typeof adminClient>;

async function recordRun(db: Db, date: string, fields: Record<string, unknown>): Promise<void> {
  const { error } = await db.from("backup_runs").upsert({ local_date: date, ...fields }, { onConflict: "local_date" });
  if (error) throw new Error(`could not record the backup run: ${error.message}`);
}

async function writePart(
  db: Db, date: string, owner: string, cursor: BackupCursor, passStartedAt: Date, deadline: number, hardStop: number,
): Promise<BackupCursor> {
  const progress: { next?: BackupCursor } = {};
  const sent = { bytes: 0 };
  const stop = { stopped: false };
  const path = partPath(date, cursor.part, owner);
  const body = byteStream(partText(db, cursor, { passStartedAt, deadline }, progress), sent, stop);
  const upload = db.storage.from(BUCKET).upload(path, body, { contentType: "application/json", upsert: true });
  const result = await beforeHardStop(upload, hardStop, "a part upload", () => { stop.stopped = true; });
  if (result.error) throw new Error(result.error.message);
  if (!progress.next) throw new Error("the upload ended before the part did");
  return { ...progress.next, parts: [...progress.next.parts, path], bytes: cursor.bytes + sent.bytes };
}

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:backup", 10, 3600);
    const db = adminClient();
    const began = Date.now();
    const hardStop = began + HARD_STOP_MS;
    const date = utcDate(new Date(began));
    const owner = randomUUID();
    const claim = await claimPass(db, JOB, date, owner, false);
    if (claim.kind === "busy") throw new HttpError(409, "conflict", "a backup run for today is in progress");
    if (claim.kind === "unavailable") throw new HttpError(503, "unavailable", "the backup's job cursor could not be claimed");
    const state = claim.state;
    if (state.done) {
      await savePass(db, JOB, date, owner, state);
      return Response.json({ ok: true, done: true, alreadyDone: true });
    }
    const saved = parseCursor(state.after);
    if (state.after && !saved) console.error("backup: unreadable cursor; the pass starts again", { date });
    const at = { cursor: saved ?? START };
    const passState = (done: boolean) => ({
      after: serializeCursor(at.cursor), listed: at.cursor.table === null, retry: [], relist: false, done,
    });
    try {
      await beforeHardStop(
        recordRun(db, date, { started_at: state.startedAt.toISOString(), finished_at: null, status: "running", error: null }),
        hardStop, "recording the run",
      );
      const deadline = began + BUDGET_MS;
      for (let parts = 0; at.cursor.table !== null; parts += 1) {
        if (parts > 0 && Date.now() >= deadline) break;
        at.cursor = await writePart(db, date, owner, at.cursor, state.startedAt, deadline, hardStop);
      }
      if (at.cursor.table !== null) {
        await beforeHardStop(savePassConfirmed(db, JOB, date, owner, passState(false)), hardStop, "saving the cursor");
        console.warn("backup: pass is not finished; the next run continues", { date, parts: at.cursor.part - 1 });
        return Response.json({ ok: true, done: false, incomplete: true, parts: at.cursor.part - 1, bytes: at.cursor.bytes });
      }
      const finishedAt = new Date();
      await beforeHardStop((async () => {
        const manifest = await db.storage.from(BUCKET).upload(
          manifestPath(date), manifestText(at.cursor, state.startedAt, finishedAt),
          { contentType: "application/json", upsert: true },
        );
        if (manifest.error) throw new Error(manifest.error.message);
        await recordRun(db, date, { finished_at: finishedAt.toISOString(), bytes: at.cursor.bytes, status: "ok", error: null });
        await savePassConfirmed(db, JOB, date, owner, passState(true));
      })(), hardStop, "finishing the pass");
      return Response.json({ ok: true, done: true, parts: at.cursor.part - 1, bytes: at.cursor.bytes });
    } catch (e) {
      const grace = began + maxDuration * 1000 - 2_000;
      const message = e instanceof Error ? e.message : "unknown";
      try {
        await beforeHardStop(savePass(db, JOB, date, owner, passState(false)), grace, "saving the cursor");
        await beforeHardStop(
          recordRun(db, date, { finished_at: new Date().toISOString(), status: "error", error: message }),
          grace, "recording the failure",
        );
      } catch (recordError) {
        console.error("backup: could not record the failed run", {
          date, error: recordError instanceof Error ? recordError.message : "unknown",
        });
      }
      throw new HttpError(500, "internal", "backup failed", { cause: e });
    }
  });
}

export const GET = POST;

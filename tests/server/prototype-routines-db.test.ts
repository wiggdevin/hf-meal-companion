import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { listPrototypeRoutines, savePrototypeRoutine } from "@/lib/server/prototype-routines";
import { anonClient, createTestUsers, HAS_BRANCH } from "../helpers/supabase";

async function expectHttpError(promise: Promise<unknown>, status: number, code: string): Promise<void> {
  try {
    await promise;
    throw new Error(`expected HttpError(${status}, ${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(status);
    expect((err as HttpError).code).toBe(code);
  }
}

const HAS_PROTOTYPE_DB = HAS_BRANCH && process.env.CRAFT_PROTOTYPE_DB === "1";

it.skipIf(!HAS_PROTOTYPE_DB)(
  "persists routines per account with CAS revisions, idempotent retries, and RLS isolation",
  async () => {
    const { a, b, admin } = await createTestUsers();
    const clear = async () => {
      const { error } = await admin
        .from("prototype_routines")
        .delete()
        .in("user_id", [a.userId, b.userId]);
      if (error) throw error;
    };

    await clear();
    try {
      expect(await listPrototypeRoutines(a.client, a.userId)).toEqual([]);
      expect(await listPrototypeRoutines(b.client, b.userId)).toEqual([]);

      // Create at rev 1 (trimming name & exercises, lowercasing UUID).
      const id = randomUUID();
      const created = await savePrototypeRoutine(a.client, a.userId, {
        id: id.toUpperCase(),
        baseRev: 0,
        name: "  Upper A  ",
        exercises: ["  Bench Press ", "Barbell Row  "],
      });
      expect(created).toEqual({
        id,
        rev: 1,
        name: "Upper A",
        exercises: ["Bench Press", "Barbell Row"],
      });
      expect(await listPrototypeRoutines(a.client, a.userId)).toEqual([created]);

      // Identical create retry is safe: returns rev 1 and leaves one row.
      const retriedCreate = await savePrototypeRoutine(a.client, a.userId, {
        id,
        baseRev: 0,
        name: "Upper A",
        exercises: ["Bench Press", "Barbell Row"],
      });
      expect(retriedCreate).toEqual(created);
      expect(await listPrototypeRoutines(a.client, a.userId)).toHaveLength(1);

      // Conflicting create for the same id fails with 409 stale.
      await expectHttpError(
        savePrototypeRoutine(a.client, a.userId, {
          id,
          baseRev: 0,
          name: "Upper B",
          exercises: ["Bench Press", "Barbell Row"],
        }),
        409,
        "stale",
      );

      // CAS edit moves rev 1 -> rev 2 and persists across reload reads.
      const edited = await savePrototypeRoutine(a.client, a.userId, {
        id,
        baseRev: 1,
        name: "Upper Heavy",
        exercises: ["Bench Press", "Barbell Row", "Overhead Press"],
      });
      expect(edited).toEqual({
        id,
        rev: 2,
        name: "Upper Heavy",
        exercises: ["Bench Press", "Barbell Row", "Overhead Press"],
      });
      expect(await listPrototypeRoutines(a.client, a.userId)).toEqual([edited]);

      // Identical edit retry returns rev 2 without advancing again.
      const retriedEdit = await savePrototypeRoutine(a.client, a.userId, {
        id,
        baseRev: 1,
        name: "Upper Heavy",
        exercises: ["Bench Press", "Barbell Row", "Overhead Press"],
      });
      expect(retriedEdit).toEqual(edited);

      // Stale edits (older baseRev with new payload, or baseRev 0 after edit) fail with 409 stale.
      await expectHttpError(
        savePrototypeRoutine(a.client, a.userId, {
          id,
          baseRev: 1,
          name: "Stale Name",
          exercises: ["Bench Press"],
        }),
        409,
        "stale",
      );
      await expectHttpError(
        savePrototypeRoutine(a.client, a.userId, {
          id,
          baseRev: 0,
          name: "Upper Heavy",
          exercises: ["Bench Press", "Barbell Row", "Overhead Press"],
        }),
        409,
        "stale",
      );
      expect(await listPrototypeRoutines(a.client, a.userId)).toEqual([edited]);

      // Account B cannot see or overwrite Account A's routine via helper or raw RLS queries.
      expect(await listPrototypeRoutines(b.client, b.userId)).toEqual([]);

      const bDirectRead = await b.client.from("prototype_routines").select("id").eq("id", id);
      expect(bDirectRead.error).toBeNull();
      expect(bDirectRead.data).toEqual([]);

      const bDirectUpdate = await b.client
        .from("prototype_routines")
        .update({ name: "Hijacked" })
        .eq("id", id)
        .select("id");
      expect(bDirectUpdate.error).toBeNull();
      expect(bDirectUpdate.data).toEqual([]);

      const bSpoofInsert = await b.client.from("prototype_routines").insert({
        user_id: a.userId,
        id: randomUUID(),
        name: "Spoof",
        exercises: ["Squat"],
        rev: 1,
      });
      expect(bSpoofInsert.error).not.toBeNull();

      await expectHttpError(
        savePrototypeRoutine(b.client, b.userId, {
          id,
          baseRev: 2,
          name: "Hijacked",
          exercises: ["Squat"],
        }),
        409,
        "stale",
      );

      // Account B can independently save its own routine under the same UUID without affecting A.
      const bCreated = await savePrototypeRoutine(b.client, b.userId, {
        id,
        baseRev: 0,
        name: "Lower A",
        exercises: ["Squat", "Romanian Deadlift"],
      });
      expect(bCreated).toEqual({
        id,
        rev: 1,
        name: "Lower A",
        exercises: ["Squat", "Romanian Deadlift"],
      });
      expect(await listPrototypeRoutines(a.client, a.userId)).toEqual([edited]);
      expect(await listPrototypeRoutines(b.client, b.userId)).toEqual([bCreated]);

      // Authenticated users have no delete grant; anon has no access.
      const aDelete = await a.client.from("prototype_routines").delete().eq("id", id);
      expect(aDelete.error).not.toBeNull();

      const anonRead = await anonClient().from("prototype_routines").select("id");
      expect(anonRead.error).not.toBeNull();
    } finally {
      await clear();
    }
  },
);

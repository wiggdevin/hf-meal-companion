"use client";
/** Who shops from one list together (`list-people.ts`), read and changed from the phone. */
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { jsonInit, readBodyOrEmpty } from "@/lib/client-http";
import type { ListPeople } from "@/lib/shopping/list-people";

const PATH = "/api/shopping/people", FAILED = "That did not work. Check your connection and try again.";
export type PeopleChange = { action: "link" } | { action: "end" } | { action: "leave" } | { action: "join"; code: string } | { action: "remove"; personId: string };
/** `code` comes with a new link, this one time. */
export type PeopleAnswer = { people: ListPeople; code?: string };

async function ask(h: AccountHandle, init: RequestInit): Promise<PeopleAnswer> {
  const res = await accountFetch(h, PATH, { cache: "no-store", ...init }, { budget: "commit" });
  if (res.ok) return accountJson<PeopleAnswer>(h, res);
  const said = (await readBodyOrEmpty<{ message?: unknown }>(h, res))?.message;
  throw new Error(res.status < 500 && typeof said === "string" ? said : FAILED);
}
export const readListPeople = async (h: AccountHandle): Promise<ListPeople> => (await ask(h, {})).people;
export const changeListPeople = (h: AccountHandle, change: PeopleChange): Promise<PeopleAnswer> => ask(h, jsonInit("POST", change));

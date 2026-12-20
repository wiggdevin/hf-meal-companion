import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { resetTestAccount } from "@/tests/helpers/account";

export const DATE = "2026-10-08";
export const GROUP_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const E1 = "e1111111-1111-4111-8111-111111111111";
export const E2 = "e2222222-2222-4222-8222-222222222222";
export const OTHER_USER = "22222222-2222-4222-8222-222222222222";
export const resetDupAccount = () => { globalThis.indexedDB = new IDBFactory(); return resetTestAccount(); };

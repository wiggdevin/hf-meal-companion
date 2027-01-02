/** Who shops from one list together. What the server says and what the sheet shows. */
/** The most people on the lists of one account, besides that account. */
export const GUESTS_MAX = 5;
/** The code of a link: 32 random bytes. It stands behind the `#`, so opening the page does not send it to a server. Only the way over the sign-in page does. */
export const LIST_CODE = /^[\w-]{43}$/;
const HASH = "#join=";
export const listLink = (origin: string, code: string) => `${origin}/shop${HASH}${code}`;
export const codeInHash = (hash: string): string | null => {
  const code = hash.startsWith(HASH) ? hash.slice(HASH.length) : "";
  return LIST_CODE.test(code) ? code : null;
};
/** A name is a shortened address. Null when the account has none that can be read. */
export type ListPeople =
  | { role: "alone"; link: string | null }
  /** `link`: until when the open link works. */
  | { role: "owner"; link: string | null; people: { id: string; name: string | null; joinedAt: string }[] }
  | { role: "guest"; host: string | null };

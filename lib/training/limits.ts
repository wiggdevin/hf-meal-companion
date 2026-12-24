// How long a saved routine and its parts may be, in a file of their own so a screen can know them without the routines client.
export const [MAX_ROUTINE_NAME, MAX_EXERCISES, MAX_EXERCISE_NAME] = [60, 12, 120];
/** The code of a coach's invite, here so that it can be checked without the coach's schemas. */
export const INVITE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const INVITE = /([?&])(?:coach=[^&#]*(&|(?=#|$)))+|(%3F|%26)(?:coach%3D(?:(?!%2[36])[^&#])*(%26|(?=%23|[&#]|$)))+/gi;
/** An address without a coach's code, and otherwise as it was. The sign-in address holds the page's address in encoded form. */
export const withoutInvite = (address: string): string =>
  address.replace(INVITE, (_all, sign, more, codedSign, codedMore) => (more && sign) || (codedMore && codedSign) || "");

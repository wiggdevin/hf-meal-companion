/**
 * Takes the place of @supabase/realtime-js, storage-js and functions-js in the browser build (next.config.ts), and of two
 * files of auth-js (at the end).
 * supabase-js creates these clients with every client it makes, but only the server uses them: photos, videos and
 * voice notes go through signed addresses from our own API. The server keeps the real packages.
 * To use one of them in the browser again, remove its alias and its name from BrowserClient (client.ts).
 */
const missing = (part: string) => (): never => {
  throw new Error(`Supabase ${part} is not in the browser build (lib/supabase/not-in-browser.ts)`);
};

export class RealtimeClient {
  /** The one call that supabase-js makes by itself, on sign-in, token refresh and sign-out. There is no channel to tell. */
  async setAuth(): Promise<void> {}
  channel = missing("realtime");
  getChannels = missing("realtime");
  removeChannel = missing("realtime");
  removeAllChannels = missing("realtime");
}
export class StorageClient { from = missing("storage"); }
export class FunctionsClient { invoke = missing("functions"); }

// supabase-js passes these on by name.
export class StorageApiError extends Error {}
export class FunctionsError extends Error {}
export class FunctionsFetchError extends FunctionsError {}
export class FunctionsHttpError extends FunctionsError {}
export class FunctionsRelayError extends FunctionsError {}
export const FunctionRegion = {};

// auth-js makes the passkey part with every client, and has the sign-in with a crypto wallet. The app offers neither.
export class WebAuthnApi {}
export const webAuthnAbortService = {}, browserSupportsWebAuthn = () => false;
const passkeys = missing("sign-in with a passkey"), wallets = missing("sign-in with a wallet");
export { passkeys as createCredential, passkeys as deserializeCredentialCreationOptions, passkeys as deserializeCredentialRequestOptions,
  passkeys as getCredential, passkeys as serializeCredentialCreationResponse, passkeys as serializeCredentialRequestResponse,
  wallets as createSiweMessage, wallets as fromHex, wallets as getAddress, wallets as toHex };

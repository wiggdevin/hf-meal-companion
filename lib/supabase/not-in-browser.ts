/**
 * Takes the place of @supabase/realtime-js, storage-js and functions-js in the browser build (next.config.ts).
 * supabase-js creates these clients with every client it makes, but only the server uses them: photos, videos and
 * voice notes go through signed addresses from our own API. Without them the client files are about 37 KB smaller.
 * The server keeps the real packages. A browser that needs one of them again: remove its alias.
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

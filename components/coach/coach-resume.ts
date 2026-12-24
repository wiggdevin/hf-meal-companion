import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { CoachError, listThreads, type ThreadSummary } from "@/lib/coach-client";
import { storedSessionUser } from "@/lib/device/stored-session";
import { browserClient } from "@/lib/supabase/client";
import { beginThreadRead } from "@/components/coach/unread-threads";
export type Resume = { userId: string | null; threadId: string | null; loading: boolean; error: string | null };
const currentKey = (id: string) => `smc:coach:current:${id}`;
const picks = new Map<string, { at: number; threadId: string | null }>();
function storeCoachThread(userId: string, threadId: string | null) {
  try { if (threadId) localStorage.setItem(currentKey(userId), threadId); else localStorage.removeItem(currentKey(userId)); }
  catch { /* ignore */ }
}
export function rememberCoachThread(userId: string, threadId: string | null): void {
  picks.set(userId, { at: beginThreadRead(), threadId }); storeCoachThread(userId, threadId);
}
export const cachedCoachThread = (id: string) => { try { return localStorage.getItem(currentKey(id)); } catch { return null; } };
export function resumeChat(threads: readonly ThreadSummary[], preferred: string | null): string | null {
  const chats = threads.filter((t) => t.kind === "chat");
  return chats.find((t) => t.id === preferred)?.id ?? chats.find((t) => t.lastMessageAt !== null)?.id ?? chats[0]?.id ?? null;
}
export function subscribeCoachResume(
  onChange: (resume: Resume) => void,
  onThreads?: (threads: ThreadSummary[], userId: string | null, all?: ThreadSummary[], startedAt?: number) => void,
): () => void {
  const auth = browserClient().auth;
  let active = true, generation = 0, events = 0, failed = false, currentUser: string | null | undefined;
  const change = (userId: string | null, retry = false) => {
    if (!active || (userId === currentUser && !retry)) return;
    failed = false; currentUser = userId; const req = ++generation;
    onThreads?.([], userId); onChange({ userId, threadId: null, loading: !!userId, error: null });
    if (!userId) return;
    const started = beginThreadRead();
    void listThreads().then((threads) => {
      if (!active || req !== generation) return;
      const chats = threads.filter((t) => t.kind === "chat"), pick = picks.get(userId), picked = !!pick && pick.at > started;
      const threadId = picked ? pick.threadId : resumeChat(chats, cachedCoachThread(userId));
      if (!picked) storeCoachThread(userId, threadId);
      onThreads?.(chats, userId, threads, started); onChange({ userId, threadId, loading: false, error: null });
    }).catch((err: unknown) => {
      if (!active || req !== generation) return; failed = true;
      const denied = err instanceof CoachError && (err.status === 401 || err.status === 403), pick = picks.get(userId);
      onChange({
        userId: denied ? null : userId, loading: false,
        threadId: denied ? null : pick && pick.at > started ? pick.threadId : cachedCoachThread(userId),
        error: denied ? "Sign in to continue." : "Could not refresh your conversation. Showing any saved messages.",
      });
    });
  };
  // Only a lost network leaves the stored sign-in good. A refused one is over, though the auth client can still hold it.
  const ask = (current: () => boolean) => {
    const held = storedSessionUser();
    void auth.getSession().then(({ data, error }) => {
      const lost = isAuthRetryableFetchError(error) && storedSessionUser() === held;
      if (current()) change(data.session?.user.id ?? (lost ? held : null));
    }).catch(() => { if (current()) change(null); });
  };
  ask(() => events === 0);
  const { data } = auth.onAuthStateChange((ev, s) => {
    const mine = events += 1;
    if (s || ev === "SIGNED_OUT" || storedSessionUser() === null) change(s?.user.id ?? null, failed);
    else ask(() => mine === events); // Events carry no error.
  });
  const online = () => { if (failed && currentUser) change(currentUser, true); };
  globalThis.addEventListener?.("online", online);
  return () => { active = false; ++generation; data.subscription.unsubscribe(); globalThis.removeEventListener?.("online", online); };
}

/** 40 px round ink icon chip placed inside a caller's 44 px tap target. */
export const ROUND = "flex h-10 w-10 items-center justify-center rounded-full text-on-primary";
export function Round({ children }: { children: React.ReactNode }) {
  return <span data-coach-round className={ROUND} style={{ background: "var(--grad-ink)" }}>{children}</span>;
}
export function SendGlyph() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M22 2 11 13" /><path d="M22 2 15 22l-4-9-9-4z" /></svg>;
}

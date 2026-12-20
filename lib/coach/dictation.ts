export const FINALISE_MS = 800, EMPTY_MS = 3_000;
export const EMPTY_COPY = "I did not catch that. Tap Record to try again.";
export const NO_SPEECH_COPY = "I did not hear anything. Tap Record to try again.";
// Kept in sync with components/VoiceCapture.tsx (verified by tests/coach/dictation.test.ts).
export const PERMISSION_COPY = "Microphone access is off. Allow it in Settings, then try again.";
export const SLOW_COPY = "Transcribing is slow right now. Type it, or try again.";
export type DictationPhase = "idle" | "listening" | "finalising" | "sent" | "empty" | "error";
export type DictationNotice = { text: string; ms: number };
export type DictationState = { phase: DictationPhase; finals: readonly string[]; interim: string; notice: DictationNotice | null; text: string; fallback: boolean };
export type DictationEvent =
  | { type: "press" | "release" | "finalised" | "settled" | "notice_expired" }
  | { type: "segment"; text: string; final: boolean } | { type: "error"; code: string };
export const initialDictation = (fallback = false): DictationState => ({ phase: "idle", finals: [], interim: "", notice: null, text: "", fallback });
export const transcriptOf = (state: DictationState) => [...state.finals, state.interim].map((part) => part.trim()).filter(Boolean).join(" ");
const settle = (state: DictationState): DictationState => {
  const text = transcriptOf(state);
  return text.length === 0
    ? { ...state, finals: [], interim: "", phase: "empty", text: "", notice: { text: EMPTY_COPY, ms: EMPTY_MS } }
    : { ...state, finals: [], interim: "", phase: "sent", text, notice: null };
};
const failed = (state: DictationState, code: string): DictationState => {
  if (code === "aborted") return state;
  if (code === "not-allowed" || code === "NotAllowedError") return { ...initialDictation(state.fallback), phase: "error", notice: { text: PERMISSION_COPY, ms: 0 } };
  if (code === "no-speech") return transcriptOf(state).length > 0 ? settle(state) : { ...initialDictation(state.fallback), phase: "error", notice: { text: NO_SPEECH_COPY, ms: 0 } };
  return initialDictation(true);
};
export function nextDictation(state: DictationState, event: DictationEvent): DictationState {
  switch (event.type) {
    case "press": return { ...initialDictation(state.fallback), phase: "listening" };
    case "segment": {
      if (state.phase !== "listening" && state.phase !== "finalising") return state;
      const next = event.final ? { ...state, finals: [...state.finals, event.text], interim: "" } : { ...state, interim: event.text };
      return state.phase === "finalising" && event.final ? settle(next) : next;
    }
    case "release": return state.phase !== "listening" ? state : state.interim === "" && state.finals.length > 0 ? settle(state) : { ...state, phase: "finalising" };
    case "finalised": return state.phase === "finalising" ? settle(state) : state;
    case "error": return failed(state, event.code);
    case "settled": return { ...initialDictation(state.fallback), notice: state.notice };
    case "notice_expired": return { ...state, notice: null };
  }
}

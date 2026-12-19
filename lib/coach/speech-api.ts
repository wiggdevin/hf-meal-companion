// Thin press-time adapter over the browser's SpeechRecognition constructor.
export type SpeechSegment = { text: string; final: boolean };
export type SpeechResultEvent = {
  resultIndex?: number;
  results: ArrayLike<ArrayLike<{ transcript?: string }> & { isFinal?: boolean }>;
};
export type RecognitionLike = {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  start: () => void; stop: () => void; abort: () => void;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  onaudiostart?: (() => void) | null;
  onstart?: (() => void) | null;
};
type RecognitionCtor = new () => RecognitionLike;
export type SpeechScope = {
  SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor;
  MediaRecorder?: unknown; navigator?: { language?: string };
};
export type SpeechHandlers = {
  onSegment: (segment: SpeechSegment) => void; onError: (code: string) => void;
  onEnd: () => void; onAudioStart?: () => void;
};
export type SpeechSession = { stop: () => void; abort: () => void };

export const speechRecognitionCtor = (scope: SpeechScope = globalThis as SpeechScope): RecognitionCtor | null =>
  scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
export const hasMediaRecorder = (scope: SpeechScope = globalThis as SpeechScope): boolean =>
  typeof scope.MediaRecorder === "function";
export const micAvailable = (scope: SpeechScope = globalThis as SpeechScope): boolean =>
  speechRecognitionCtor(scope) !== null || hasMediaRecorder(scope);

export function newSegments(
  event: SpeechResultEvent, alreadyFinal: ReadonlySet<number>,
): { index: number; text: string; final: boolean }[] {
  const out: { index: number; text: string; final: boolean }[] = [];
  const from = typeof event.resultIndex === "number" ? event.resultIndex : 0;
  for (let index = from; index < event.results.length; index += 1) {
    const result = event.results[index];
    const final = result?.isFinal === true;
    if (final && alreadyFinal.has(index)) continue;
    out.push({ index, text: result?.[0]?.transcript ?? "", final });
  }
  return out;
}

export function startListening(handlers: SpeechHandlers, scope: SpeechScope = globalThis as SpeechScope): SpeechSession | null {
  const Ctor = speechRecognitionCtor(scope);
  if (Ctor === null) return null;
  const recognition = new Ctor();
  recognition.lang = scope.navigator?.language ?? "en-US";
  recognition.interimResults = true;
  recognition.continuous = true;
  recognition.maxAlternatives = 1;

  const alreadyFinal = new Set<number>();
  let live = true;
  let opened = false;
  recognition.onresult = (event) => {
    if (!live) return;
    for (const seg of newSegments(event, alreadyFinal)) {
      if (seg.final) alreadyFinal.add(seg.index);
      handlers.onSegment({ text: seg.text, final: seg.final });
    }
  };
  recognition.onerror = (event) => { if (live) handlers.onError(event.error ?? "unknown"); };
  recognition.onend = () => { if (live) { live = false; handlers.onEnd(); } };
  const audioStarted = () => { if (live && !opened) { opened = true; handlers.onAudioStart?.(); } };
  recognition.onaudiostart = audioStarted;
  recognition.onstart = audioStarted;
  try { recognition.start(); }
  catch (e) {
    live = false;
    handlers.onError(e instanceof Error && e.name ? e.name : "start-failed");
    return null;
  }
  // Keep listeners alive after stop() so WebKit's trailing final result is delivered before onend.
  return { stop: () => recognition.stop(), abort: () => { live = false; recognition.abort(); } };
}

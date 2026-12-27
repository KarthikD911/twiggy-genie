// Use the browser's speech recognition API, without adding an audio service or
// changing the chat/checkout contracts. Not every browser implements this API.
export type VoiceLanguage = "en-IN" | "hi-IN";
export type VoiceResult = { isFinal: boolean; 0?: { transcript: string } };
export type VoiceRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<VoiceResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
export type VoiceConstructor = new () => VoiceRecognition;
export type VoiceState = {
  status: "starting" | "listening" | "finishing" | "ready" | "error";
  final: string;
  interim: string;
  message?: string;
};
type SpeechEnvironment = { isSecureContext?: boolean; SpeechRecognition?: VoiceConstructor; webkitSpeechRecognition?: VoiceConstructor };
export function voiceAvailability(environment: SpeechEnvironment | undefined) {
  if (environment?.isSecureContext === false) return { constructor: null, reason: "Voice input needs HTTPS or localhost." };
  const constructor = environment?.SpeechRecognition ?? environment?.webkitSpeechRecognition;
  return constructor ? { constructor, reason: null } : { constructor: null, reason: "Voice input is unavailable in this browser. You can still type your request." };
}

export function readVoiceResults(results: ArrayLike<VoiceResult>) {
  const final: string[] = [];
  const interim: string[] = [];
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    const transcript = result?.[0]?.transcript.trim();
    if (result && transcript) (result.isFinal ? final : interim).push(transcript);
  }
  return { final: final.join(" "), interim: interim.join(" ") };
}

export function appendTranscript(draft: string, transcript: string) {
  if (!transcript.trim()) return draft;
  return [draft.trimEnd(), transcript.trim()].filter(Boolean).join(" ");
}

export function voiceError(code: string) {
  switch (code) {
    case "not-allowed": case "service-not-allowed": return "Microphone or speech recognition permission was denied. Check your browser settings or type instead.";
    case "audio-capture": return "No working microphone was found. Check your device or type instead.";
    case "no-speech": return "No speech was detected. Try again or type your request.";
    case "network": return "The browser’s speech service could not connect. Try again or type your request.";
    case "language-not-supported": return "This speech language is not supported by your browser. Try another language or type.";
    case "aborted": return "Voice input was interrupted. Try again or type.";
    default: return "Voice input could not finish. Try again or type instead.";
  }
}

// Each recording owns its handlers and timers. Cancellation disconnects UI
// callbacks before aborting so late browser events cannot leak into another conversation.
export function createVoiceCapture(recognition: VoiceRecognition, language: VoiceLanguage, onState: (state: VoiceState) => void) {
  recognition.lang = language;
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  let state: VoiceState = { status: "starting", final: "", interim: "" };
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function emit(next: VoiceState) { if (!closed) { state = next; onState(state); } }
  function detach() {
    closed = true;
    clearTimeout(timer);
    recognition.onresult = recognition.onerror = recognition.onend = null;
    // A permission-delayed start may arrive after cancellation. Never resume
    // the UI; immediately abort that session as well.
    recognition.onstart = abort;
  }
  function abort() { try { recognition.abort(); } catch { /* recognition may already be closed */ } }
  function finish(message?: string) {
    if (closed) return;
    const next: VoiceState = state.final
      ? { status: "ready", final: state.final, interim: "", message }
      : { status: "error", final: "", interim: "", message: message ?? "No speech was captured. Try again or type your request." };
    detach();
    // Explicitly release the browser session even after a natural end.
    abort();
    onState(next);
  }
  function stop() {
    if (closed || state.status === "finishing") return;
    emit({ ...state, status: "finishing" });
    clearTimeout(timer);
    // Wait briefly for final results, then terminate if the browser hangs.
    timer = setTimeout(() => { finish("Speech recognition stopped before all words were captured."); }, 4000);
    try { recognition.stop(); } catch { finish("Voice input could not finish. Review any captured words or try again."); }
  }
  recognition.onstart = () => {
    if (closed) { abort(); return; }
    if (state.status === "starting") emit({ ...state, status: "listening" });
  };
  recognition.onresult = (event) => {
    if (closed) return;
    const result = readVoiceResults(event.results);
    emit({ ...state, ...result });
    // Single-utterance mode: do not wait for a browser inactivity timeout
    // once a final utterance is available. Preserve text for explicit review.
    if (result.final && !result.interim) stop();
  };
  recognition.onerror = (event) => finish(voiceError(event.error));
  recognition.onend = () => finish();
  return {
    start() {
      if (closed) return;
      emit(state);
      timer = setTimeout(stop, 30000);
      try { recognition.start(); }
      catch { finish("Voice input could not start. Check your browser permissions or type instead."); }
    },
    stop,
    cancel() {
      if (!closed) detach();
      // Also retry release when a completed transcript is accepted/dismissed.
      abort();
    },
  };
}

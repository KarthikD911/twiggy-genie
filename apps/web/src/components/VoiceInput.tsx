import { useEffect, useRef, useState } from "react";
import { createVoiceCapture, voiceAvailability, type VoiceLanguage, type VoiceState } from "../voice";

export function VoiceInput({ busy, onUse }: { busy: boolean; onUse: (transcript: string) => void }) {
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const [state, setState] = useState<VoiceState | null>(null);
  const capture = useRef<ReturnType<typeof createVoiceCapture> | null>(null);
  const availability = voiceAvailability(typeof window === "undefined" ? undefined : window);
  const recording = state?.status === "starting" || state?.status === "listening" || state?.status === "finishing";

  function close() {
    capture.current?.cancel();
    capture.current = null;
    setState(null);
    setOpen(false);
  }

  useEffect(() => {
    // Leaving the page or switching tabs must not leave a listening session.
    const onVisibility = () => { if (document.hidden) close(); };
    window.addEventListener("pagehide", close);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", close);
      document.removeEventListener("visibilitychange", onVisibility);
      capture.current?.cancel();
      capture.current = null;
    };
  }, []);
  useEffect(() => { if (busy) close(); }, [busy]);

  function start() {
    if (!availability.constructor || busy || recording) return;
    capture.current?.cancel();
    try {
      capture.current = createVoiceCapture(new availability.constructor(), language, setState);
      capture.current.start();
    } catch {
      setState({ status: "error", final: "", interim: "", message: "Voice input could not start. Check browser permissions or type instead." });
    }
  }

  return <>
    <button type="button" className={`voice-button ${recording ? "voice-recording" : ""}`} disabled={busy}
      aria-label={open ? "Close voice input" : "Open voice input"} aria-expanded={open} title="Voice input"
      onClick={() => open ? close() : setOpen(true)}>
      <span className="voice-mic" aria-hidden="true"><span /></span>
      <span className="voice-button-label">Voice</span>
    </button>
    {open && <section className="voice-panel" aria-label="Voice input">
      <div className="voice-heading"><div><h2>Speak to Genie</h2><p>Say your craving, edit the transcript, then send it.</p></div>
        <button className="voice-close" type="button" aria-label="Close voice input" onClick={close}>×</button></div>
      {availability.reason ? <p className="voice-message" role="status">{availability.reason}</p> : <>
        <label className="voice-language">Speech language
          <select value={language} disabled={recording || busy} onChange={(event) => setLanguage(event.target.value as VoiceLanguage)}>
            <option value="en-IN">English (India)</option><option value="hi-IN">Hindi (India)</option>
          </select>
        </label>
        <p className="voice-helper">Hinglish recognition varies by browser. Your browser may send audio to its speech service. Twiggy Genie receives only the text you choose to send.</p>
        {recording && <div className="voice-listening" role="status"><span className="voice-pulse" aria-hidden="true" />{state?.status === "starting" ? "Starting microphone…" : state?.status === "finishing" ? "Finishing transcript…" : "Listening…"}</div>}
        {(state?.final || state?.interim) && <div className="voice-transcript" aria-label="Captured transcript"><span>{state.final}</span>{state.interim && <span className="voice-interim"> {state.interim}</span>}</div>}
        {state?.message && <p className="voice-message" role="status">{state.message}</p>}
        <div className="voice-actions">
          {recording ? <button type="button" className="consumer-primary" disabled={state?.status === "finishing"} onClick={() => capture.current?.stop()}>Stop recording</button>
            : <button type="button" className="consumer-primary" disabled={busy} onClick={start}>{state ? "Record again" : "Start recording"}</button>}
          {state?.status === "ready" && state.final && <button type="button" className="consumer-secondary" disabled={busy} onClick={() => { onUse(state.final); close(); }}>Use transcript</button>}
          <button type="button" className="consumer-text" onClick={close}>{recording ? "Discard recording" : "Cancel"}</button>
        </div>
      </>}
    </section>}
  </>;
}

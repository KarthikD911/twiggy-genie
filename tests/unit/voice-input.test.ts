import { afterEach, describe, expect, it, vi } from "vitest";
import { appendTranscript, createVoiceCapture, readVoiceResults, voiceAvailability, voiceError, type VoiceRecognition, type VoiceState } from "../../apps/web/src/voice";

function recognition(): VoiceRecognition {
  return { lang: "", continuous: false, interimResults: false, maxAlternatives: 0,
    onstart: null, onresult: null, onerror: null, onend: null,
    start: vi.fn(), stop: vi.fn(), abort: vi.fn() };
}
function setup() {
  const engine = recognition();
  const states: VoiceState[] = [];
  const capture = createVoiceCapture(engine, "hi-IN", (state) => states.push(state));
  return { engine, states, capture };
}
afterEach(() => vi.useRealTimers());

describe("voice input", () => {
  it("feature-detects both browser prefixes and rejects insecure contexts", () => {
    const Constructor = class { constructor() { return recognition(); } } as unknown as new () => VoiceRecognition;
    expect(voiceAvailability({ SpeechRecognition: Constructor }).constructor).toBe(Constructor);
    expect(voiceAvailability({ webkitSpeechRecognition: Constructor }).constructor).toBe(Constructor);
    expect(voiceAvailability({ isSecureContext: false, SpeechRecognition: Constructor }).constructor).toBeNull();
    expect(voiceAvailability(undefined).reason).toContain("type");
  });
  it("separates final and interim transcript, recalculating instead of duplicating text", () => {
    expect(readVoiceResults([{ isFinal: true, 0: { transcript: "Kuch teekha" } }, { isFinal: false, 0: { transcript: "under 300" } }])).toEqual({ final: "Kuch teekha", interim: "under 300" });
    expect(readVoiceResults([{ isFinal: true, 0: { transcript: "Kuch teekha" } }, { isFinal: true, 0: { transcript: "under 300" } }])).toEqual({ final: "Kuch teekha under 300", interim: "" });
  });
  it("adds only chosen text to the draft without replacing existing text", () => {
    expect(appendTranscript("Veg only ", "under ₹300")).toBe("Veg only under ₹300");
    expect(appendTranscript("", "हाँ, order kar do")).toBe("हाँ, order kar do");
    expect(appendTranscript("avoid peanuts ", " ")).toBe("avoid peanuts ");
  });
  it("starts only when requested, waits for final results before ready, and respects selected locale", () => {
    const { engine, states, capture } = setup();
    expect(engine.lang).toBe("hi-IN");
    expect(engine.interimResults).toBe(true);
    expect(engine.start).not.toHaveBeenCalled();
    capture.start();
    engine.onstart?.();
    engine.onresult?.({ results: [{ isFinal: false, 0: { transcript: "haan" } }] });
    expect(states.at(-1)).toMatchObject({ status: "listening", final: "", interim: "haan" });
    capture.stop();
    engine.onresult?.({ results: [{ isFinal: true, 0: { transcript: "haan" } }] });
    expect(states.at(-1)?.status).toBe("finishing");
    engine.onend?.();
    expect(states.at(-1)).toEqual({ status: "ready", final: "haan", interim: "", message: undefined });
  });
  it("rejects interim-only speech instead of silently committing it", () => {
    const { engine, states, capture } = setup();
    capture.start();
    engine.onresult?.({ results: [{ isFinal: false, 0: { transcript: "place order" } }] });
    engine.onend?.();
    expect(states.at(-1)).toMatchObject({ status: "error", final: "", interim: "" });
  });
  it("cancels and ignores even previously queued events", () => {
    const { engine, states, capture } = setup();
    capture.start();
    const late = engine.onresult!;
    const lateEnd = engine.onend!;
    capture.cancel();
    late({ results: [{ isFinal: true, 0: { transcript: "secret" } }] });
    lateEnd();
    expect(engine.abort).toHaveBeenCalledOnce();
    expect(engine.onresult).toBeNull();
    expect(states).toHaveLength(1);
  });
  it("gives a useful permission error and cleans up", () => {
    const { engine, states, capture } = setup();
    capture.start();
    engine.onerror?.({ error: "not-allowed" });
    expect(states.at(-1)).toMatchObject({ status: "error", message: expect.stringContaining("permission") });
    expect(engine.abort).toHaveBeenCalledOnce();
    expect(voiceError("network")).toContain("connect");
  });
  it("bounds stalled recognition, keeping final text for explicit review", () => {
    vi.useFakeTimers();
    const { engine, states, capture } = setup();
    capture.start();
    engine.onresult?.({ results: [{ isFinal: false, 0: { transcript: "dosa" } }] });
    vi.advanceTimersByTime(30000);
    expect(engine.stop).toHaveBeenCalledOnce();
    expect(states.at(-1)?.status).toBe("finishing");
    engine.onresult?.({ results: [{ isFinal: true, 0: { transcript: "dosa" } }] });
    vi.advanceTimersByTime(4000);
    expect(engine.abort).toHaveBeenCalledOnce();
    expect(states.at(-1)).toMatchObject({ status: "ready", final: "dosa" });
  });
  it("stops promptly on final speech and releases after end and dismissal", () => {
    const { engine, states, capture } = setup();
    capture.start();
    engine.onstart?.();
    engine.onresult?.({ results: [{ isFinal: true, 0: { transcript: "dosa" } }] });
    expect(engine.stop).toHaveBeenCalledOnce();
    expect(states.at(-1)?.status).toBe("finishing");
    engine.onend?.();
    expect(engine.abort).toHaveBeenCalledOnce();
    expect(states.at(-1)).toMatchObject({ status: "ready", final: "dosa" });
    capture.cancel();
    expect(engine.abort).toHaveBeenCalledTimes(2);
    expect(engine.onresult).toBeNull();
  });
  it("aborts a queued start that arrives after cancellation", () => {
    const { engine, states, capture } = setup();
    capture.start();
    const lateStart = engine.onstart!;
    capture.cancel();
    lateStart();
    engine.onstart?.();
    expect(engine.abort).toHaveBeenCalledTimes(3);
    expect(states).toHaveLength(1);
  });
  it("handles synchronous browser start failures", () => {
    const { engine, states, capture } = setup();
    vi.mocked(engine.start).mockImplementation(() => { throw new Error("NotAllowedError"); });
    capture.start();
    expect(states.at(-1)).toMatchObject({ status: "error", message: expect.stringContaining("permissions") });
    expect(engine.onend).toBeNull();
  });
});

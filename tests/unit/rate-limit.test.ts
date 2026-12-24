import { describe, expect, it } from "vitest";
import { AppError } from "../../apps/server/src/errors.ts";
import { createOpenAiCompatibleProvider } from "../../apps/server/src/genie/llm.ts";
import { parseRetryAfterMs, RequestLimiter } from "../../apps/server/src/genie/rate-limit.ts";

function sseBody(): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'));
      controller.close();
    },
  });
}

describe("request limiter", () => {
  it("paces more than 8 requests into the next minute and keeps concurrency at 1", async () => {
    let now = 0;
    const waits: number[] = [];
    const limiter = new RequestLimiter(8, {
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms);
        now += ms;
      },
    });

    const started: number[] = [];
    await Promise.all(
      Array.from({ length: 9 }, async () => {
        await limiter.acquire();
        started.push(now);
      }),
    );

    expect(started).toHaveLength(9);
    expect(started.slice(0, 8).every((stamp) => stamp === 0)).toBe(true);
    expect(started[8]).toBeGreaterThanOrEqual(60_000);
    expect(waits.length).toBeGreaterThan(0);
  });

  it("parses Retry-After seconds and rejects invalid values", () => {
    expect(parseRetryAfterMs("12")).toBe(12_000);
    expect(parseRetryAfterMs("soon")).toBeNull();
    expect(parseRetryAfterMs(null)).toBeNull();
  });
});

describe("HTTP 429 handling", () => {
  it("does not retry a 429 when Retry-After is missing", async () => {
    let calls = 0;
    const provider = createOpenAiCompatibleProvider({
      name: "gemini",
      baseUrl: "https://example.test/v1",
      apiKey: "test-key",
      model: "gemini-3.5-flash-lite",
      fetchImpl: async () => {
        calls += 1;
        return new Response("quota", { status: 429 });
      },
    });

    await expect(
      provider.streamTurn({
        messages: [{ role: "user", content: "hello" }],
        tools: [],
        onToken: () => undefined,
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(AppError);
    expect(calls).toBe(1);
  });

  it("retries once when a valid Retry-After is within the bound", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const provider = createOpenAiCompatibleProvider({
      name: "gemini",
      baseUrl: "https://example.test/v1",
      apiKey: "test-key",
      model: "gemini-3.5-flash-lite",
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response("quota", { status: 429, headers: { "retry-after": "2" } });
        }
        return new Response(sseBody(), { status: 200 });
      },
    });

    const result = await provider.streamTurn({
      messages: [{ role: "user", content: "hello" }],
      tools: [],
      onToken: () => undefined,
      signal: new AbortController().signal,
    });
    expect(result.text).toBe("ok");
    expect(calls).toBe(2);
    expect(sleeps).toEqual([2000]);
  });

  it("does not retry when Retry-After is longer than the bound", async () => {
    let calls = 0;
    const provider = createOpenAiCompatibleProvider({
      name: "gemini",
      baseUrl: "https://example.test/v1",
      apiKey: "test-key",
      model: "gemini-3.5-flash-lite",
      maxRetryAfterMs: 60_000,
      fetchImpl: async () => {
        calls += 1;
        return new Response("quota", { status: 429, headers: { "retry-after": "3600" } });
      },
    });

    await expect(
      provider.streamTurn({
        messages: [{ role: "user", content: "hello" }],
        tools: [],
        onToken: () => undefined,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ details: { provider_status: 429 } });
    expect(calls).toBe(1);
  });
});

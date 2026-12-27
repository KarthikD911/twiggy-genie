import { describe, expect, it } from "vitest";
import { readChatEvents, readEventStream } from "../../apps/web/src/sse.ts";

function stream(...parts: string[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
      controller.close();
    },
  });
}

describe("browser SSE reader", () => {
  it("accepts split chunks, comments, CRLF, and multiline data", async () => {
    const received: Record<string, unknown>[] = [];
    await readChatEvents(stream(
      ": heartbeat\r\n\r\nevent: conversation\r\ndata: {\"conversation_id\":\"cnv_demo\"}\r",
      "\n\r\nevent: done\r\ndata: {\"message\":\r\ndata: \"Ready\"}\r\n\r\n",
    ), (event) => received.push(event));
    expect(received).toEqual([
      { type: "conversation", conversation_id: "cnv_demo" },
      { type: "done", message: "Ready" },
    ]);
  });

  it("finishes and cancels the stream after done even when the connection stays open", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('data: {"type":"done","message":"Ready"}\n\n')); },
      cancel() { cancelled = true; },
    });
    const received: Record<string, unknown>[] = [];
    await readChatEvents(body, (event) => received.push(event));
    expect(received).toEqual([{ type: "done", message: "Ready" }]);
    expect(cancelled).toBe(true);
  });

  it("rejects a stream cut off without done", async () => {
    await expect(readChatEvents(stream("data: {\"type\":\"token\",\"text\":\"partial\"}\n\n"), () => undefined))
      .rejects.toThrow("connection ended");
  });

  it("preserves the server error on a stream that fails before done", async () => {
    await expect(readChatEvents(stream("event: error\ndata: {\"message\":\"Chat failed\"}\n\n"), () => undefined))
      .rejects.toThrow("Chat failed");
  });

  it("does not dispatch an incomplete frame", async () => {
    const events: Record<string, unknown>[] = [];
    await readEventStream(stream("event: done\ndata: {\"message\":\"unfinished\"}"), (event) => events.push(event));
    expect(events).toEqual([]);
  });

  it("still accepts order snapshot events without a done event", async () => {
    const events: Record<string, unknown>[] = [];
    await readEventStream(stream("event: snapshot\ndata: {\"order\":{\"order_id\":\"demo\"}}\n\n"), (event) => events.push(event));
    expect(events).toEqual([{ type: "snapshot", order: { order_id: "demo" } }]);
  });
});

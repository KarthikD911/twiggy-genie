// SSE framing is independent of network chunk boundaries. Comments are heartbeats.
export async function readEventStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: Record<string, unknown>) => void,
  onActivity?: () => void,
  shouldStop?: () => boolean,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventName = "";
  let data: string[] = [];
  function line(value: string) {
    if (value === "") {
      if (data.length) {
        const event: unknown = JSON.parse(data.join("\n"));
        if (!event || typeof event !== "object" || Array.isArray(event)) {
          throw new Error("Invalid server event.");
        }
        const payload = event as Record<string, unknown>;
        if (eventName && !payload.type) payload.type = eventName;
        onEvent(payload);
      }
      eventName = "";
      data = [];
    } else if (value.startsWith("event:")) {
      eventName = value.slice(6).replace(/^ /, "");
    } else if (value.startsWith("data:")) {
      data.push(value.slice(5).replace(/^ /, ""));
    }
  }
  function consume() {
    let at: number;
    while ((at = buffer.indexOf("\n")) !== -1) {
      line(buffer.slice(0, at).replace(/\r$/, ""));
      buffer = buffer.slice(at + 1);
      if (shouldStop?.()) return;
    }
  }
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      onActivity?.();
      buffer += decoder.decode(value, { stream: true });
      consume();
      if (shouldStop?.()) return;
    }
    buffer += decoder.decode();
    consume();
    // An incomplete frame is not a completed event.
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function readChatEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: Record<string, unknown>) => void,
  onActivity?: () => void,
) {
  let completed = false;
  let reportedError: string | undefined;
  await readEventStream(body, (event) => {
    if (event.type === "done") completed = true;
    if (event.type === "error") reportedError = String(event.message ?? "Genie could not finish the request.");
    onEvent(event);
  }, onActivity, () => completed);
  if (!completed) throw new Error(reportedError ?? "The connection ended before Genie finished. Check your cart and try again if needed.");
}

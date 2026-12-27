import { readChatEvents, readEventStream } from "./sse";

const TOKEN_KEY = "twiggy.session.token";
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export function readToken(): string {
  return sessionStorage.getItem(TOKEN_KEY) ?? "";
}

export function writeToken(token: string) {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

export function maskToken(token: string): string {
  if (!token) return "";
  if (token.length <= 8) return "••••";
  return `${token.slice(0, 4)}…${token.slice(-4)}`;
}

async function parseError(response: Response): Promise<Error & { code?: string; details?: Record<string, unknown> }> {
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    details?: Record<string, unknown>;
  };
  const error = new Error(body.message ?? `Request failed with status ${response.status}`) as Error & {
    code?: string;
    details?: Record<string, unknown>;
  };
  error.code = body.error;
  error.details = body.details;
  return error;
}

export async function api<T>(path: string, options: RequestInit = {}, token = readToken()): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  const externalAbort = () => controller.abort();
  if (options.signal?.aborted) externalAbort();
  else options.signal?.addEventListener("abort", externalAbort, { once: true });
  try {
    const response = await fetch(apiUrl(path), { ...options, headers, signal: controller.signal });
    if (!response.ok) throw await parseError(response);
    return (await response.json()) as T;
  } catch (error) {
    if (controller.signal.aborted && !options.signal?.aborted) {
      throw new Error("The server is taking too long to respond. Check the current state before repeating an action.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", externalAbort);
  }
}

export async function streamOrderEvents(
  orderId: string,
  onEvent: (event: Record<string, unknown>) => void,
  signal?: AbortSignal,
) {
  const response = await fetch(apiUrl(`/api/orders/${orderId}/events`), {
    headers: {
      Accept: "text/event-stream",
      Authorization: `Bearer ${readToken()}`,
    },
    signal,
  });
  if (!response.ok || !response.body) throw await parseError(response);

  await readEventStream(response.body, onEvent);
}

export async function streamChat(
  body: { message: string; conversation_id?: string; approve?: boolean },
  onEvent: (event: Record<string, unknown>) => void,
) {
  // A cold free instance can take a minute to wake. Never blindly retry a
  // chat POST: the server may already have changed a cart or placed an order.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10 * 60_000);
  let idleTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => controller.abort(), 90_000);
  const resetIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), 75_000);
  };
  try {
    const response = await fetch(apiUrl("/api/chat"), {
      method: "POST",
      headers: {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        Authorization: `Bearer ${readToken()}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw await parseError(response);
    if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
      throw new Error("Genie did not return a chat stream. Please try again when the server is ready.");
    }
    resetIdle();
    await readChatEvents(response.body, onEvent, resetIdle);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("Genie is taking longer than expected. Check your cart and orders before sending again.");
    }
    throw error;
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(timer);
  }
}

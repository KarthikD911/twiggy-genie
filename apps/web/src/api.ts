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
  const response = await fetch(apiUrl(path), { ...options, headers });
  if (!response.ok) throw await parseError(response);
  return (await response.json()) as T;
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

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      const eventLine = chunk.split("\n").find((line) => line.startsWith("event: "));
      const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
      if (!dataLine) continue;
      const payload = JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
      if (eventLine) payload.type = eventLine.slice(7);
      onEvent(payload);
    }
  }
}

export async function streamChat(
  body: { message: string; conversation_id?: string; approve?: boolean },
  onEvent: (event: Record<string, unknown>) => void,
) {
  const response = await fetch(apiUrl("/api/chat"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${readToken()}`,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) throw await parseError(response);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
      if (!dataLine) continue;
      onEvent(JSON.parse(dataLine.slice(6)) as Record<string, unknown>);
    }
  }
}

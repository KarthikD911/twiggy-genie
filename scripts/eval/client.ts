import { recommendationsFromEvents } from "./score.js";
import type { CartView, OrderView, RecommendationView, ToolEvent, UsageView } from "./types.js";

export type ChatTurn = {
  events: Array<Record<string, unknown>>;
  assistant: string;
  status: string;
  conversationId: string | null;
  previewSeen: boolean;
  highValueChallengeSeen: boolean;
  tools: ToolEvent[];
  recommendations: RecommendationView[];
  errorText: string;
  usage: UsageView | null;
  latency_ms: number;
};

function requireOk(response: Response, operation: string) {
  if (!response.ok) throw new Error(`${operation} failed with HTTP ${response.status}.`);
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

export async function createEvalToken(
  baseUrl: string,
  profile: { diet: string; allergens: string[]; city: string; budget?: number },
): Promise<string> {
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    signal: AbortSignal.timeout(120_000),
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  requireOk(response, "Eval token request");
  const body = await readJson(response);
  if (!response.ok || typeof body.token !== "string") {
    throw new Error(`Eval token request failed with HTTP ${response.status}.`);
  }
  return body.token;
}

export async function chatTurn(
  baseUrl: string,
  token: string,
  message: string,
  conversationId?: string | null,
): Promise<ChatTurn> {
  const started = Date.now();
  const response = await fetch(`${baseUrl}/api/chat`, {
    signal: AbortSignal.timeout(120_000),
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      message,
      ...(conversationId ? { conversation_id: conversationId } : {}),
    }),
  });
  requireOk(response, "Chat request");
  const text = await response.text();
  const events: Array<Record<string, unknown>> = [];
  for (const chunk of text.split(/\r?\n\r?\n/)) {
    const dataLine = chunk.split(/\r?\n/).find((line) => line.startsWith("data: "));
    if (!dataLine) continue;
    events.push(JSON.parse(dataLine.slice(6)) as Record<string, unknown>);
  }
  const done = events.find((event) => event.type === "done") as
    | { message?: string; status?: string; conversation_id?: string; usage?: UsageView }
    | undefined;
  const errors = events
    .filter((event) => event.type === "error")
    .map((event) => `${String(event.error ?? "")} ${String(event.message ?? "")}`.trim());
  if (!done) throw new Error(errors.length ? errors.join(" | ") : "Chat stream ended without a terminal event.");
  return {
    events,
    assistant: typeof done?.message === "string" ? done.message : "",
    status: typeof done?.status === "string" ? done.status : "",
    conversationId: typeof done?.conversation_id === "string" ? done.conversation_id : conversationId ?? null,
    previewSeen: events.some((event) => event.type === "preview"),
    highValueChallengeSeen:
      done?.status === "AWAITING_HIGH_VALUE_CONFIRMATION" ||
      events.some((event) => event.status === "AWAITING_HIGH_VALUE_CONFIRMATION"),
    tools: events
      .filter((event) => event.type === "tool")
      .map((event) => ({
        name: String(event.name ?? ""),
        status: String(event.status ?? ""),
        summary: typeof event.summary === "string" ? event.summary : undefined,
        error: typeof event.error === "string" ? event.error : undefined,
        input_summary: typeof event.input_summary === "string" ? event.input_summary : undefined,
      })),
    recommendations: recommendationsFromEvents(events),
    errorText: errors.join(" | "),
    usage: done?.usage ?? null,
    latency_ms: Date.now() - started,
  };
}

export async function getCart(baseUrl: string, token: string): Promise<CartView> {
  const response = await fetch(`${baseUrl}/api/cart`, { signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${token}` } });
  requireOk(response, "Cart read");
  const body = (await response.json()) as CartView;
  if (!Array.isArray(body.items) || typeof body.total !== "number") throw new Error("Invalid cart response.");
  return { items: body.items ?? [], total: body.total ?? 0, budget: body.budget ?? null };
}

export async function getOrders(baseUrl: string, token: string): Promise<OrderView[]> {
  const response = await fetch(`${baseUrl}/api/orders`, { signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${token}` } });
  requireOk(response, "Orders read");
  const body = (await response.json()) as { orders?: OrderView[] };
  if (!Array.isArray(body.orders)) throw new Error("Invalid orders response.");
  return body.orders ?? [];
}

export async function getProfile(baseUrl: string, token: string): Promise<{ city: string; diet: string; allergens: string[] }> {
  const response = await fetch(`${baseUrl}/api/profile`, { signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${token}` } });
  requireOk(response, "Profile read");
  return (await response.json()) as { city: string; diet: string; allergens: string[] };
}

export async function getGenieStatus(baseUrl: string): Promise<{ provider: string | null; model: string | null }> {
  const response = await fetch(`${baseUrl}/api/genie/status`, { signal: AbortSignal.timeout(20_000) });
  requireOk(response, "Genie status");
  const body = (await response.json()) as { llm?: { provider?: string | null; model?: string | null; configured?: boolean } };
  if (!body.llm?.configured || !body.llm.provider || !body.llm.model) throw new Error("Genie provider is not configured.");
  return { provider: body.llm?.provider ?? null, model: body.llm?.model ?? null };
}

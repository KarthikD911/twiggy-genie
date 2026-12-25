import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
import { createApp } from "../../apps/server/src/app.ts";

config({ path: resolve(process.cwd(), ".env") });

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim() && process.env.AUTH_SECRET?.trim());

type SseEvent = {
  event: string;
  data: Record<string, unknown>;
};

async function readSseUntil(
  url: string,
  token: string | undefined,
  predicate: (events: SseEvent[]) => boolean,
  timeoutMs = 8000,
): Promise<{ status: number; events: SseEvent[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers: Record<string, string> = { Accept: "text/event-stream" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const events: SseEvent[] = [];
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok || !response.body) {
      return { status: response.status, events };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (!predicate(events)) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";
      for (const chunk of chunks) {
        const eventLine = chunk.split("\n").find((line) => line.startsWith("event: "));
        const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
        if (!eventLine || !dataLine) continue;
        events.push({
          event: eventLine.slice(7),
          data: JSON.parse(dataLine.slice(6)) as Record<string, unknown>,
        });
      }
    }
    return { status: response.status, events };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { status: 200, events };
    }
    throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

describe.skipIf(!hasDatabase)("authenticated order SSE tracking", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | undefined;
  const previous = {
    accepted: process.env.ORDER_ACCEPTED_AFTER_SECONDS,
    preparing: process.env.ORDER_PREPARING_AFTER_SECONDS,
    out: process.env.ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS,
    delivered: process.env.ORDER_DELIVERED_AFTER_SECONDS,
  };

  beforeAll(async () => {
    process.env.ORDER_ACCEPTED_AFTER_SECONDS = "2";
    process.env.ORDER_PREPARING_AFTER_SECONDS = "30";
    process.env.ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS = "40";
    process.env.ORDER_DELIVERED_AFTER_SECONDS = "50";
    app = await createApp();
    const server = createServer(app);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("The test server did not bind a TCP port.");
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
    closeServer = () =>
      new Promise((resolveClose, reject) => {
        server.close((error) => (error ? reject(error) : resolveClose()));
      });
  });

  afterAll(async () => {
    process.env.ORDER_ACCEPTED_AFTER_SECONDS = previous.accepted;
    process.env.ORDER_PREPARING_AFTER_SECONDS = previous.preparing;
    process.env.ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS = previous.out;
    process.env.ORDER_DELIVERED_AFTER_SECONDS = previous.delivered;
    await closeServer?.();
  });

  async function signup(email: string) {
    const response = await request(app).post("/api/auth/signup").send({
      email,
      password: "correct-horse",
      display_name: "SSE User",
      city: "Bengaluru",
      address: "Test address",
      diet: "veg",
      allergens: [],
      budget: 1000,
    });
    expect(response.status).toBe(201);
    return response.body.token as string;
  }

  async function placeOrder(token: string) {
    const added = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0005", quantity: 1 });
    expect(added.status).toBe(201);
    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);
    const placed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(placed.status).toBe(201);
    return placed.body.order_id as string;
  }

  it("rejects unauthenticated and cross-user SSE subscriptions", async () => {
    const owner = await signup(`sse-owner-${Date.now()}@example.invalid`);
    const other = await signup(`sse-other-${Date.now()}@example.invalid`);
    const orderId = await placeOrder(owner);

    const unauthenticated = await fetch(`${baseUrl}/api/orders/${orderId}/events`);
    expect(unauthenticated.status).toBe(401);

    const stolen = await fetch(`${baseUrl}/api/orders/${orderId}/events`, {
      headers: { Authorization: `Bearer ${other}` },
    });
    expect(stolen.status).toBe(403);
  });

  it("pushes simulated status changes only to the owning user", async () => {
    const owner = await signup(`sse-track-${Date.now()}@example.invalid`);
    const orderId = await placeOrder(owner);
    const result = await readSseUntil(
      `${baseUrl}/api/orders/${orderId}/events`,
      owner,
      (events) =>
        events.some((event) => event.event === "snapshot") &&
        events.some((event) => {
          const order = event.data.order as { status?: string; order_id?: string } | undefined;
          return order?.order_id === orderId && order.status !== undefined && order.status !== "PLACED";
        }),
      12000,
    );

    expect(result.status).toBe(200);
    const snapshot = result.events.find((event) => event.event === "snapshot");
    expect(snapshot?.data.simulated).toBe(true);
    expect((snapshot?.data.order as { order_id?: string } | undefined)?.order_id).toBe(orderId);
    expect((snapshot?.data.order as { simulated?: boolean } | undefined)?.simulated).toBe(true);
    const advanced = result.events.find((event) => {
      const order = event.data.order as { status?: string; order_id?: string } | undefined;
      return order?.order_id === orderId && order.status !== undefined && order.status !== "PLACED";
    });
    expect(advanced).toBeTruthy();
    expect(["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]).toContain(
      (advanced?.data.order as { status?: string } | undefined)?.status,
    );
  });

  it("sends a fresh snapshot after reconnect and publishes cancellation", async () => {
    const owner = await signup(`sse-reconnect-${Date.now()}@example.invalid`);
    const orderId = await placeOrder(owner);

    const first = await readSseUntil(
      `${baseUrl}/api/orders/${orderId}/events`,
      owner,
      (events) => events.some((event) => event.event === "snapshot"),
    );
    expect(first.status).toBe(200);

    const cancelled = await request(app)
      .post(`/api/orders/${orderId}/cancel`)
      .set("Authorization", `Bearer ${owner}`)
      .send({ reason: "sse reconnect check" });
    expect(cancelled.status).toBe(200);

    const second = await readSseUntil(
      `${baseUrl}/api/orders/${orderId}/events`,
      owner,
      (events) => events.some((event) => event.event === "snapshot"),
    );
    expect(second.status).toBe(200);
    const snapshot = second.events.find((event) => event.event === "snapshot");
    expect((snapshot?.data.order as { status?: string } | undefined)?.status).toBe("CANCELLED");
    expect((snapshot?.data.order as { simulated?: boolean } | undefined)?.simulated).toBe(true);
  });
});

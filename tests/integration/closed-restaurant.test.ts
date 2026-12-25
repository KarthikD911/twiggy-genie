import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../../apps/server/src/app.ts";
import type { LlmProvider } from "../../apps/server/src/genie/llm.ts";

config({ path: resolve(process.cwd(), ".env") });

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim() && process.env.AUTH_SECRET?.trim());

type ScriptTurn = {
  text?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: string }>;
};

function scriptedProvider(script: { turns: ScriptTurn[]; index: number }): LlmProvider {
  return {
    name: "scripted-test",
    async streamTurn({ onToken }) {
      const turn = script.turns[script.index] ?? { text: "I am waiting for your next instruction." };
      script.index += 1;
      if (turn.text) onToken(turn.text);
      return { text: turn.text ?? "", toolCalls: turn.toolCalls ?? [] };
    },
  };
}

async function readSse(response: request.Response) {
  const events: Array<Record<string, unknown>> = [];
  for (const chunk of response.text.split("\n\n")) {
    const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
    if (!dataLine) continue;
    events.push(JSON.parse(dataLine.slice(6)) as Record<string, unknown>);
  }
  return events;
}

describe.skipIf(!hasDatabase)("closed restaurant ordering choices", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | undefined;
  const script = { turns: [] as ScriptTurn[], index: 0 };

  beforeAll(async () => {
    app = await createApp({ llmProvider: scriptedProvider(script) });
    const server = createServer(app);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("The test server did not bind a TCP port.");
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
    process.env.MCP_BASE_URL = `${baseUrl}/mcp`;
    closeServer = () =>
      new Promise((resolveClose, reject) => {
        server.close((error) => (error ? reject(error) : resolveClose()));
      });
  });

  afterAll(async () => {
    await closeServer?.();
  });

  async function signup(email: string) {
    const response = await request(app).post("/api/auth/signup").send({
      email,
      password: "correct-horse",
      display_name: "Closed Restaurant User",
      city: "Bengaluru",
      address: "Closed restaurant address",
      diet: "veg",
      allergens: ["peanut"],
      budget: 300,
    });
    expect(response.status).toBe(201);
    return response.body.token as string;
  }

  it("keeps closed restaurants out of MCP search, Smart Basket, and Genie recommendations", async () => {
    const token = await signup(`closed-search-${Date.now()}@example.invalid`);
    const client = new Client({ name: "closed-restaurant-test", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    try {
      const search = await client.callTool({
        name: "search_restaurants",
        arguments: {
          city: "Bengaluru",
          diet: "veg",
          exclude_allergens: ["peanut"],
          min_spice_level: 3,
          max_price: 300,
          budget: 300,
          limit: 20,
        },
      });
      const payload = search.structuredContent as {
        ok: boolean;
        data: { restaurants: Array<{ id: string; is_open: boolean }> };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data.restaurants.some((restaurant) => restaurant.id === "R013")).toBe(false);
      expect(payload.data.restaurants.every((restaurant) => restaurant.is_open)).toBe(true);

      const closedDiscovery = await client.callTool({
        name: "search_restaurants",
        arguments: {
          query: "Spice Junction 13",
          city: "Bengaluru",
          is_open: false,
          limit: 5,
        },
      });
      const closedPayload = closedDiscovery.structuredContent as {
        ok: boolean;
        data: {
          restaurants: Array<{
            id: string;
            is_open: boolean;
            ordering_available?: boolean;
            availability_note?: string;
          }>;
        };
      };
      expect(closedPayload.ok).toBe(true);
      expect(closedPayload.data.restaurants.some((restaurant) => restaurant.id === "R013")).toBe(true);
      expect(closedPayload.data.restaurants.every((restaurant) => restaurant.is_open === false)).toBe(true);
      expect(closedPayload.data.restaurants.every((restaurant) => restaurant.ordering_available === false)).toBe(true);
      expect(
        closedPayload.data.restaurants.every((restaurant) =>
          String(restaurant.availability_note ?? "").includes("cannot be treated as an ordering choice"),
        ),
      ).toBe(true);
    } finally {
      await client.close();
    }

    const basket = await request(app)
      .post("/api/smart-basket")
      .set("Authorization", `Bearer ${token}`)
      .send({ min_spice_level: 3, max_price: 300, budget: 300, limit: 10 });
    expect(basket.status).toBe(200);
    expect(
      (basket.body.recommendations as Array<{ restaurant_id: string }>).some((item) => item.restaurant_id === "R013"),
    ).toBe(false);

    script.index = 0;
    script.turns = [
      {
        toolCalls: [
          {
            id: "c1",
            name: "search_restaurants",
            arguments: JSON.stringify({
              city: "Bengaluru",
              diet: "veg",
              exclude_allergens: ["peanut"],
              min_spice_level: 3,
              max_price: 300,
              budget: 300,
            }),
          },
        ],
      },
      { text: "Here are verified options." },
    ];
    const chat = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ message: "₹300 ke andar kuch teekha veg chahiye, peanuts bilkul nahi" });
    const events = await readSse(chat);
    const recommendations = events
      .filter((event) => event.type === "recommendations")
      .flatMap((event) => (Array.isArray(event.recommendations) ? event.recommendations : []));
    expect(recommendations.length).toBeGreaterThan(0);
    expect(recommendations.some((item) => (item as { restaurant_id?: string }).restaurant_id === "R013")).toBe(false);
    expect(recommendations.every((item) => (item as { is_open?: boolean }).is_open === true)).toBe(true);

    script.index = 0;
    script.turns = [
      {
        toolCalls: [
          {
            id: "c2",
            name: "get_menu",
            arguments: JSON.stringify({ restaurant_id: "R013" }),
          },
        ],
      },
      { text: "Here is the menu." },
    ];
    const closedMenuChat = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ message: "Show me the Spice Junction 13 menu" });
    const closedMenuEvents = await readSse(closedMenuChat);
    const closedMenuRecommendations = closedMenuEvents
      .filter((event) => event.type === "recommendations")
      .flatMap((event) => (Array.isArray(event.recommendations) ? event.recommendations : []));
    expect(closedMenuRecommendations.some((item) => (item as { restaurant_id?: string }).restaurant_id === "R013")).toBe(
      false,
    );
  });

  it("rejects add-to-cart and checkout attempts for a closed restaurant dish", async () => {
    const token = await signup(`closed-cart-${Date.now()}@example.invalid`);
    const added = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0305", quantity: 1 });
    expect(added.status).toBe(409);
    expect(added.body.error).toBe("RESTAURANT_CLOSED");

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`).send({});
    expect(preview.status).toBeGreaterThanOrEqual(400);

    const placed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: "missing-closed-confirmation" });
    expect(placed.status).toBeGreaterThanOrEqual(400);

    const client = new Client({ name: "closed-checkout-test", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    try {
      const mcpAdd = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0305", quantity: 1 },
      });
      expect(mcpAdd.isError).toBe(true);
      const addPayload = mcpAdd.structuredContent as { ok: boolean; error?: string };
      expect(addPayload.ok).toBe(false);
      expect(addPayload.error).toBe("RESTAURANT_CLOSED");

      const mcpPreview = await client.callTool({ name: "preview_order", arguments: {} });
      expect(mcpPreview.isError).toBe(true);

      const mcpPlace = await client.callTool({
        name: "place_order",
        arguments: { confirmation_id: "missing-closed-confirmation" },
      });
      expect(mcpPlace.isError).toBe(true);
    } finally {
      await client.close();
    }

    expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`)).body.orders).toHaveLength(0);
    expect((await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`)).body.items).toHaveLength(0);
  });
});

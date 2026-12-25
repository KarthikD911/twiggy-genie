import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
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

describe.skipIf(!hasDatabase)("Hinglish gates and preference memory", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let closeServer: (() => Promise<void>) | undefined;
  const script = { turns: [] as ScriptTurn[], index: 0 };

  beforeAll(async () => {
    process.env.ORDER_ACCEPTED_AFTER_SECONDS = "0";
    process.env.ORDER_PREPARING_AFTER_SECONDS = "0";
    process.env.ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS = "0";
    process.env.ORDER_DELIVERED_AFTER_SECONDS = "0";
    app = await createApp({
      llmProvider: scriptedProvider(script),
    });
    const server = createServer(app);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("The test server did not bind a TCP port.");
    }
    process.env.MCP_BASE_URL = `http://127.0.0.1:${address.port}/mcp`;
    closeServer = () =>
      new Promise((resolveClose, reject) => {
        server.close((error) => (error ? reject(error) : resolveClose()));
      });
  });

  afterAll(async () => {
    await closeServer?.();
  });

  async function signup(
    email: string,
    options: { diet?: string; allergens?: string[]; budget?: number } = {},
  ) {
    const response = await request(app).post("/api/auth/signup").send({
      email,
      password: "correct-horse",
      display_name: "Hinglish User",
      city: "Bengaluru",
      address: "Hinglish address",
      diet: options.diet ?? "veg",
      allergens: options.allergens ?? [],
      budget: options.budget ?? 1000,
    });
    expect(response.status).toBe(201);
    return response.body.token as string;
  }

  async function placeDeliveredOrder(token: string, dishId: string) {
    const added = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: dishId, quantity: 1 });
    expect(added.status).toBe(201);
    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`).send({});
    expect(preview.status).toBe(200);
    const placed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(placed.status).toBe(201);
    const tracked = await request(app)
      .get(`/api/orders/${placed.body.order_id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(tracked.body.status).toBe("DELIVERED");
    return placed.body.order_id as string;
  }

  it("treats Hinglish wait and modified approval as non-placement", async () => {
    script.index = 0;
    script.turns = [
      { toolCalls: [{ id: "h1", name: "add_to_cart", arguments: JSON.stringify({ dish_id: "D0005", quantity: 1 }) }] },
      { toolCalls: [{ id: "h2", name: "preview_order", arguments: "{}" }] },
      { text: "Please review the preview." },
      { toolCalls: [{ id: "h2b", name: "preview_order", arguments: "{}" }] },
      { text: "Please review the preview again." },
      {
        toolCalls: [{ id: "h3", name: "update_cart", arguments: JSON.stringify({ cart_item_id: "ITEM", quantity: 2 }) }],
      },
      { toolCalls: [{ id: "h4", name: "preview_order", arguments: "{}" }] },
      { text: "The cart is now two. Please review the new preview." },
    ];

    const token = await signup(`hinglish-modify-${Date.now()}@example.invalid`);
    const first = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ message: "Idli add karke preview dikhao" });
    const firstEvents = await readSse(first);
    const conversationId = firstEvents.find((event) => event.type === "done")?.conversation_id as string;
    expect(firstEvents.some((event) => event.type === "preview")).toBe(true);

    const cart = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    script.turns[5] = {
      toolCalls: [
        { id: "h3", name: "update_cart", arguments: JSON.stringify({ cart_item_id: cart.body.items[0].id, quantity: 2 }) },
      ],
    };

    const rejected = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "nahi, ruko" });
    const rejectedEvents = await readSse(rejected);
    expect(rejectedEvents.some((event) => event.status === "ORDER_PLACED")).toBe(false);
    expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`)).body.orders).toHaveLength(0);

    const previewAgain = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "preview dikhao" });
    expect((await readSse(previewAgain)).some((event) => event.type === "preview")).toBe(true);

    const modified = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "haan, lekin do kar do" });
    const modifiedEvents = await readSse(modified);
    expect(modifiedEvents.some((event) => event.type === "preview")).toBe(true);
    expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`)).body.orders).toHaveLength(0);

    const approved = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "haan, order kar do" });
    expect((await readSse(approved)).some((event) => event.status === "ORDER_PLACED")).toBe(true);
    const orders = await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`);
    expect(orders.body.orders).toHaveLength(1);
    expect(orders.body.orders[0].items[0].quantity).toBe(2);
  });

  async function previewSingleDish(token: string, dishId: string, message: string) {
    script.index = 0;
    script.turns = [
      { toolCalls: [{ id: "q1", name: "add_to_cart", arguments: JSON.stringify({ dish_id: dishId, quantity: 1 }) }] },
      { toolCalls: [{ id: "q2", name: "preview_order", arguments: "{}" }] },
      { text: "Please review the preview." },
    ];
    const first = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ message });
    const events = await readSse(first);
    const conversationId = events.find((event) => event.type === "done")?.conversation_id as string;
    expect(events.some((event) => event.type === "preview")).toBe(true);
    return conversationId;
  }

  it("explains a rejected quantity increase and does not treat the earlier haan as consent", async () => {
    const token = await signup(`hinglish-budget-${Date.now()}@example.invalid`, { budget: 500 });
    const conversationId = await previewSingleDish(token, "D0005", "Idli add karke preview dikhao");

    const modified = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "haan, lekin do kar do" });
    const modifiedEvents = await readSse(modified);
    const done = modifiedEvents.find((event) => event.type === "done");
    expect(modifiedEvents.some((event) => event.status === "ORDER_PLACED")).toBe(false);
    expect(modifiedEvents.some((event) => event.type === "preview")).toBe(false);
    expect(String(done?.message ?? "")).toContain("The modification was not applied.");
    expect(String(done?.message ?? "")).toContain("1 × Idli Sambar");
    expect(String(done?.message ?? "")).toContain("₹286");
    expect(String(done?.message ?? "")).toContain("₹572");
    expect(String(done?.message ?? "")).toContain("₹500");
    expect(String(done?.message ?? "")).toContain("cheaper option");
    expect(String(done?.message ?? "")).toContain("higher budget");

    const cart = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(cart.body.items[0].quantity).toBe(1);
    expect(cart.body.total).toBe(286);
    expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`)).body.orders).toHaveLength(0);

    const premature = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "haan, order kar do" });
    const prematureEvents = await readSse(premature);
    expect(prematureEvents.some((event) => event.status === "ORDER_PLACED")).toBe(false);
    expect(String(prematureEvents.find((event) => event.type === "done")?.message ?? "")).toContain("fresh preview");
    expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`)).body.orders).toHaveLength(0);

    script.index = 0;
    script.turns = [
      { toolCalls: [{ id: "q3", name: "preview_order", arguments: "{}" }] },
      { text: "Please review the preview again." },
    ];
    const previewAgain = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "preview dikhao" });
    expect((await readSse(previewAgain)).some((event) => event.type === "preview")).toBe(true);
    expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`)).body.orders).toHaveLength(0);

    const approved = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "haan, order kar do" });
    expect((await readSse(approved)).some((event) => event.status === "ORDER_PLACED")).toBe(true);
    const orders = await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`);
    expect(orders.body.orders).toHaveLength(1);
    expect(orders.body.orders[0].items[0].quantity).toBe(1);
  });

  it("applies a successful quantity increase only after a fresh preview and new approval", async () => {
    const token = await signup(`hinglish-qty-${Date.now()}@example.invalid`, { budget: 1000 });
    const conversationId = await previewSingleDish(token, "D0005", "Add idli and preview the order");

    const modified = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "yes, but make it two" });
    const modifiedEvents = await readSse(modified);
    expect(modifiedEvents.some((event) => event.type === "preview")).toBe(true);
    expect(modifiedEvents.some((event) => event.status === "ORDER_PLACED")).toBe(false);
    expect(String(modifiedEvents.find((event) => event.type === "done")?.message ?? "")).toContain(
      "not as approval to place the order",
    );
    const cart = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(cart.body.items[0].quantity).toBe(2);
    expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`)).body.orders).toHaveLength(0);

    const approved = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "Yes, place the order." });
    expect((await readSse(approved)).some((event) => event.status === "ORDER_PLACED")).toBe(true);
    const orders = await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`);
    expect(orders.body.orders[0].items[0].quantity).toBe(2);
  });

  it("treats mixed Hindi, Hinglish, and English approval-with-modification as a cart change", async () => {
    for (const phrase of ["haan, but make it two", "yes, lekin do kar do", "हाँ, लेकिन दो कर दो"]) {
      const token = await signup(`hinglish-mixed-${Date.now()}-${phrase.length}@example.invalid`, { budget: 1000 });
      const conversationId = await previewSingleDish(token, "D0005", "Idli add karke preview dikhao");
      const modified = await request(app)
        .post("/api/chat")
        .set("Authorization", `Bearer ${token}`)
        .send({ conversation_id: conversationId, message: phrase });
      const events = await readSse(modified);
      expect(events.some((event) => event.status === "ORDER_PLACED")).toBe(false);
      expect(events.some((event) => event.type === "preview")).toBe(true);
      expect((await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`)).body.items[0].quantity).toBe(2);
      expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`)).body.orders).toHaveLength(0);
    }
  });

  it("requires a second Hinglish approval for a high-value order", async () => {
    const token = await signup(`hinglish-high-${Date.now()}@example.invalid`, { budget: 500 });
    const approval = await request(app)
      .post("/api/profile/budget-requests")
      .set("Authorization", `Bearer ${token}`)
      .send({ budget: 3000 });
    const confirmed = await request(app)
      .post("/api/profile/budget-requests/confirm")
      .set("Authorization", `Bearer ${token}`)
      .send({ approval_id: approval.body.approval_id });
    expect(confirmed.status).toBe(200);

    script.index = 0;
    script.turns = [
      { toolCalls: [{ id: "v1", name: "add_to_cart", arguments: JSON.stringify({ dish_id: "D0001", quantity: 6 }) }] },
      { toolCalls: [{ id: "v2", name: "preview_order", arguments: "{}" }] },
      { text: "Please review this high-value preview." },
    ];

    const previewChat = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ message: "chhe Mysore Masala Dosa order karo" });
    const previewEvents = await readSse(previewChat);
    const conversationId = previewEvents.find((event) => event.type === "done")?.conversation_id as string;
    expect(previewEvents.some((event) => event.type === "preview")).toBe(true);

    const firstApproval = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "haan, order kar do" });
    expect((await readSse(firstApproval)).some((event) => event.status === "AWAITING_HIGH_VALUE_CONFIRMATION")).toBe(true);
    expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`)).body.orders).toHaveLength(0);

    const secondApproval = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "haan, confirm order" });
    expect((await readSse(secondApproval)).some((event) => event.status === "ORDER_PLACED")).toBe(true);
  });

  it("does not suggest a previous dish after a new allergen or diet restriction", async () => {
    const token = await signup(`memory-profile-${Date.now()}@example.invalid`, { diet: "nonveg", budget: 1000 });
    const menu = await request(app).get("/api/restaurants/R001/menu").set("Authorization", `Bearer ${token}`);
    expect(menu.status).toBe(200);
    const peanutDish = (menu.body.dishes as Array<{ id: string; allergens: string[]; veg_type: string; jain_friendly: boolean }>).find(
      (dish) => dish.allergens.includes("peanut"),
    );
    const nonJainVeg = (menu.body.dishes as Array<{ id: string; allergens: string[]; veg_type: string; jain_friendly: boolean }>).find(
      (dish) => dish.veg_type === "veg" && !dish.jain_friendly && dish.allergens.length === 0,
    );
    expect(peanutDish?.id).toBeTruthy();
    await placeDeliveredOrder(token, peanutDish!.id);

    const before = await request(app).get("/api/preferences/memory").set("Authorization", `Bearer ${token}`);
    expect(before.status).toBe(200);
    expect(before.body.suggestions.some((item: { dish_id: string }) => item.dish_id === peanutDish!.id)).toBe(true);

    const patched = await request(app)
      .patch("/api/profile")
      .set("Authorization", `Bearer ${token}`)
      .send({ allergens: ["peanut"] });
    expect(patched.status).toBe(200);

    const afterAllergen = await request(app).get("/api/preferences/memory").set("Authorization", `Bearer ${token}`);
    expect(afterAllergen.body.suggestions.some((item: { dish_id: string }) => item.dish_id === peanutDish!.id)).toBe(false);
    expect(
      afterAllergen.body.unavailable.some((item: { dish_id: string }) => item.dish_id === peanutDish!.id),
    ).toBe(true);

    if (nonJainVeg) {
      const dietToken = await signup(`memory-diet-${Date.now()}@example.invalid`, { diet: "veg", budget: 1000 });
      await placeDeliveredOrder(dietToken, nonJainVeg.id);
      const dietPatch = await request(app)
        .patch("/api/profile")
        .set("Authorization", `Bearer ${dietToken}`)
        .send({ diet: "jain" });
      expect(dietPatch.status).toBe(200);
      const afterDiet = await request(app).get("/api/preferences/memory").set("Authorization", `Bearer ${dietToken}`);
      expect(afterDiet.body.suggestions.some((item: { dish_id: string }) => item.dish_id === nonJainVeg.id)).toBe(false);
    }
  });

  it("isolates preference memory by user and honours opt-out and clear", async () => {
    const owner = await signup(`memory-owner-${Date.now()}@example.invalid`);
    const other = await signup(`memory-other-${Date.now()}@example.invalid`);
    await placeDeliveredOrder(owner, "D0005");

    const ownerMemory = await request(app).get("/api/preferences/memory").set("Authorization", `Bearer ${owner}`);
    const otherMemory = await request(app).get("/api/preferences/memory").set("Authorization", `Bearer ${other}`);
    expect(ownerMemory.body.completed_order_count).toBe(1);
    expect(ownerMemory.body.suggestions.length).toBeGreaterThan(0);
    expect(otherMemory.body.completed_order_count).toBe(0);
    expect(otherMemory.body.suggestions).toEqual([]);

    const usual = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${owner}`)
      .send({ message: "I want my usual." });
    const usualEvents = await readSse(usual);
    expect(usualEvents.some((event) => event.type === "recommendations")).toBe(true);
    expect((await request(app).get("/api/cart").set("Authorization", `Bearer ${owner}`)).body.items).toHaveLength(0);
    expect((await request(app).get("/api/orders").set("Authorization", `Bearer ${owner}`)).body.orders).toHaveLength(1);

    const optedOut = await request(app)
      .patch("/api/preferences/memory")
      .set("Authorization", `Bearer ${owner}`)
      .send({ enabled: false });
    expect(optedOut.body.enabled).toBe(false);
    expect(optedOut.body.suggestions).toEqual([]);

    const turnedOn = await request(app)
      .patch("/api/preferences/memory")
      .set("Authorization", `Bearer ${owner}`)
      .send({ enabled: true });
    expect(turnedOn.body.suggestions.length).toBeGreaterThan(0);

    const cleared = await request(app)
      .post("/api/preferences/memory/clear")
      .set("Authorization", `Bearer ${owner}`)
      .send({});
    expect(cleared.body.completed_order_count).toBe(0);
    expect(cleared.body.suggestions).toEqual([]);
  });
});

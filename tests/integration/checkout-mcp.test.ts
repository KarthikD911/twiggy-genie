import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createDatabase, restaurants } from "@twiggy/database";
import { createApp } from "../../apps/server/src/app.ts";

config({ path: resolve(process.cwd(), ".env") });

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim() && process.env.AUTH_SECRET?.trim());

describe.skipIf(!hasDatabase)("checkout, simulator, and MCP", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    process.env.ORDER_ACCEPTED_AFTER_SECONDS = "3600";
    process.env.ORDER_PREPARING_AFTER_SECONDS = "3600";
    process.env.ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS = "3600";
    process.env.ORDER_DELIVERED_AFTER_SECONDS = "3600";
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
    await closeServer?.();
  });

  async function signup(email: string, diet = "veg", allergens: string[] = [], budget = 500) {
    const response = await request(app).post("/api/auth/signup").send({
      email,
      password: "correct-horse",
      display_name: "Checkout User",
      city: "Bengaluru",
      address: "Checkout address",
      diet,
      allergens,
      budget,
    });
    expect(response.status).toBe(201);
    return response.body.token as string;
  }

  async function addDish(token: string, dishId: string, quantity = 1) {
    const response = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: dishId, quantity });
    expect(response.status).toBe(201);
    return response.body;
  }

  it("rejects missing, invalid, expired, reused, stale, and cross-user confirmations", async () => {
    const owner = await signup(`confirm-owner-${Date.now()}@example.invalid`, "veg", [], 1000);
    const other = await signup(`confirm-other-${Date.now()}@example.invalid`, "veg", [], 1000);
    await addDish(owner, "D0005");

    const missing = await request(app).post("/api/orders").set("Authorization", `Bearer ${owner}`).send({});
    expect(missing.status).toBe(409);
    expect(missing.body.error).toBe("CONFIRMATION_REQUIRED");

    const invalid = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${owner}`)
      .send({ confirmation_id: "not-a-real-confirmation" });
    expect(invalid.status).toBe(409);
    expect(invalid.body.error).toBe("CONFIRMATION_REQUIRED");

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${owner}`);
    expect(preview.status).toBe(200);
    expect(preview.body.confirmation_id).toBeTruthy();
    expect(preview.body.total).toBe(286);

    const crossUser = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${other}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(crossUser.status).toBe(403);
    expect(crossUser.body.error).toBe("FORBIDDEN");

    const cart = await request(app).get("/api/cart").set("Authorization", `Bearer ${owner}`);
    const stale = await request(app)
      .patch(`/api/cart/items/${cart.body.items[0].id}`)
      .set("Authorization", `Bearer ${owner}`)
      .send({ quantity: 2 });
    expect(stale.status).toBe(200);

    const stalePlace = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${owner}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(stalePlace.status).toBe(409);
    expect(["CONFIRMATION_STALE", "CART_VERSION_MISMATCH"]).toContain(stalePlace.body.error);

    const fresh = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${owner}`);
    const placed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${owner}`)
      .send({ confirmation_id: fresh.body.confirmation_id });
    expect(placed.status).toBe(201);
    expect(placed.body.status).toBe("PLACED");
    expect(placed.body.items[0].unit_price).toBe(286);

    const reused = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${owner}`)
      .send({ confirmation_id: fresh.body.confirmation_id });
    expect(reused.status).toBe(201);
    expect(reused.body.order_id).toBe(placed.body.order_id);
    expect(reused.body.idempotent_retry).toBe(true);

    const previousTtl = process.env.CONFIRMATION_TTL_SECONDS;
    process.env.CONFIRMATION_TTL_SECONDS = "1";
    const expireUser = await signup(`confirm-expire-${Date.now()}@example.invalid`, "veg", [], 1000);
    await addDish(expireUser, "D0005");
    const expirePreview = await request(app)
      .post("/api/orders/preview")
      .set("Authorization", `Bearer ${expireUser}`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 1200));
    const expired = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${expireUser}`)
      .send({ confirmation_id: expirePreview.body.confirmation_id });
    expect(expired.status).toBe(409);
    expect(expired.body.error).toBe("CONFIRMATION_EXPIRED");
    process.env.CONFIRMATION_TTL_SECONDS = previousTtl;
  });

  it("places only one order when the same confirmation is submitted concurrently", async () => {
    const token = await signup(`concurrent-${Date.now()}@example.invalid`, "veg", [], 1000);
    await addDish(token, "D0005");
    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    const [first, second] = await Promise.all([
      request(app)
        .post("/api/orders")
        .set("Authorization", `Bearer ${token}`)
        .send({ confirmation_id: preview.body.confirmation_id }),
      request(app)
        .post("/api/orders")
        .set("Authorization", `Bearer ${token}`)
        .send({ confirmation_id: preview.body.confirmation_id }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses[0]).toBe(201);
    expect(statuses[1]).toBe(201);
    expect(first.body.order_id).toBe(second.body.order_id);

    const listed = await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`);
    expect(listed.body.orders).toHaveLength(1);
  });

  it("rechecks diet, allergens, closed restaurants, and budget at placement", async () => {
    const dietUser = await signup(`place-diet-${Date.now()}@example.invalid`, "veg", [], 1000);
    await addDish(dietUser, "D0001");
    const dietPreview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${dietUser}`);
    const dietPatch = await request(app)
      .patch("/api/profile")
      .set("Authorization", `Bearer ${dietUser}`)
      .send({ diet: "jain" });
    expect(dietPatch.status).toBe(200);
    const dietPlace = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${dietUser}`)
      .send({ confirmation_id: dietPreview.body.confirmation_id });
    expect(dietPlace.status).toBe(409);
    expect(dietPlace.body.error).toBe("DIET_VIOLATION");

    const allergenUser = await signup(`place-allergen-${Date.now()}@example.invalid`, "veg", [], 1000);
    await addDish(allergenUser, "D0010");
    const allergenPreview = await request(app)
      .post("/api/orders/preview")
      .set("Authorization", `Bearer ${allergenUser}`);
    await request(app)
      .patch("/api/profile")
      .set("Authorization", `Bearer ${allergenUser}`)
      .send({ allergens: ["peanut"] });
    const allergenPlace = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${allergenUser}`)
      .send({ confirmation_id: allergenPreview.body.confirmation_id });
    expect(allergenPlace.status).toBe(409);
    expect(allergenPlace.body.error).toBe("ALLERGEN_CONFLICT");

    const closedUser = await signup(`place-closed-${Date.now()}@example.invalid`, "veg", [], 1000);
    await addDish(closedUser, "D0001");
    const closedPreview = await request(app)
      .post("/api/orders/preview")
      .set("Authorization", `Bearer ${closedUser}`);
    const { db, client } = createDatabase(process.env.DATABASE_URL!);
    try {
      await db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, "R001"));
      const closedPlace = await request(app)
        .post("/api/orders")
        .set("Authorization", `Bearer ${closedUser}`)
        .send({ confirmation_id: closedPreview.body.confirmation_id });
      expect(closedPlace.status).toBe(409);
      expect(closedPlace.body.error).toBe("RESTAURANT_CLOSED");
    } finally {
      await db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, "R001"));
      await client.end({ timeout: 5 });
    }

    const budgetUser = await signup(`place-budget-${Date.now()}@example.invalid`, "veg", [], 1000);
    await addDish(budgetUser, "D0001");
    const budgetPreview = await request(app)
      .post("/api/orders/preview")
      .set("Authorization", `Bearer ${budgetUser}`);
    await request(app).patch("/api/profile").set("Authorization", `Bearer ${budgetUser}`).send({ budget: 100 });
    const budgetPlace = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${budgetUser}`)
      .send({ confirmation_id: budgetPreview.body.confirmation_id });
    expect(budgetPlace.status).toBe(409);
    expect(budgetPlace.body.error).toBe("BUDGET_EXCEEDED");
  });

  it("requires budget approval and a separate high-value confirmation above ₹2,000", async () => {
    const token = await signup(`high-value-${Date.now()}@example.invalid`, "veg", [], 500);

    const silentRaise = await request(app)
      .patch("/api/profile")
      .set("Authorization", `Bearer ${token}`)
      .send({ budget: 3000 });
    expect(silentRaise.status).toBe(409);
    expect(silentRaise.body.error).toBe("BUDGET_APPROVAL_REQUIRED");

    const tooSmall = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0001", quantity: 6 });
    expect(tooSmall.status).toBe(409);
    expect(tooSmall.body.error).toBe("BUDGET_EXCEEDED");

    const approval = await request(app)
      .post("/api/profile/budget-requests")
      .set("Authorization", `Bearer ${token}`)
      .send({ budget: 3000 });
    expect(approval.status).toBe(201);
    const confirmed = await request(app)
      .post("/api/profile/budget-requests/confirm")
      .set("Authorization", `Bearer ${token}`)
      .send({ approval_id: approval.body.approval_id });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.budget).toBe(3000);

    const cart = await addDish(token, "D0001", 6);
    expect(cart.total).toBe(2058);

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.total).toBe(2058);
    expect(preview.body.requires_additional_confirmation).toBe(true);

    const firstPlace = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(firstPlace.status).toBe(409);
    expect(firstPlace.body.error).toBe("HIGH_VALUE_RECONFIRMATION_REQUIRED");
    expect(firstPlace.body.details.confirmation_id).toBeTruthy();
    expect(firstPlace.body.details.total).toBe(2058);

    const listedAfterChallenge = await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`);
    expect(listedAfterChallenge.body.orders).toHaveLength(0);

    const placed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: firstPlace.body.details.confirmation_id });
    expect(placed.status).toBe(201);
    expect(placed.body.total).toBe(2058);
    expect(placed.body.items[0].quantity).toBe(6);
    expect(placed.body.items[0].unit_price).toBe(343);
  });

  it("tracks and cancels only the owner's simulated order", async () => {
    const owner = await signup(`track-owner-${Date.now()}@example.invalid`, "veg", [], 1000);
    const other = await signup(`track-other-${Date.now()}@example.invalid`, "veg", [], 1000);
    await addDish(owner, "D0005");
    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${owner}`);
    const placed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${owner}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(placed.status).toBe(201);

    const stolenTrack = await request(app)
      .get(`/api/orders/${placed.body.order_id}`)
      .set("Authorization", `Bearer ${other}`);
    expect(stolenTrack.status).toBe(403);

    const stolenCancel = await request(app)
      .post(`/api/orders/${placed.body.order_id}/cancel`)
      .set("Authorization", `Bearer ${other}`)
      .send({ reason: "not mine" });
    expect(stolenCancel.status).toBe(403);

    const tracked = await request(app)
      .get(`/api/orders/${placed.body.order_id}`)
      .set("Authorization", `Bearer ${owner}`);
    expect(tracked.status).toBe(200);
    expect(tracked.body.simulated).toBe(true);
    expect(tracked.body.history[0].status).toBe("PLACED");

    const cancelled = await request(app)
      .post(`/api/orders/${placed.body.order_id}/cancel`)
      .set("Authorization", `Bearer ${owner}`)
      .send({ reason: "changed mind" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("CANCELLED");

    const cancelAgain = await request(app)
      .post(`/api/orders/${placed.body.order_id}/cancel`)
      .set("Authorization", `Bearer ${owner}`)
      .send({});
    expect(cancelAgain.status).toBe(409);
    expect(cancelAgain.body.error).toBe("ORDER_NOT_CANCELLABLE");
  });

  it("advances a simulated order through the documented lifecycle", async () => {
    const previous = {
      accepted: process.env.ORDER_ACCEPTED_AFTER_SECONDS,
      preparing: process.env.ORDER_PREPARING_AFTER_SECONDS,
      out: process.env.ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS,
      delivered: process.env.ORDER_DELIVERED_AFTER_SECONDS,
    };
    process.env.ORDER_ACCEPTED_AFTER_SECONDS = "0";
    process.env.ORDER_PREPARING_AFTER_SECONDS = "0";
    process.env.ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS = "0";
    process.env.ORDER_DELIVERED_AFTER_SECONDS = "0";

    const token = await signup(`lifecycle-${Date.now()}@example.invalid`, "veg", [], 1000);
    await addDish(token, "D0005");
    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    const placed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    const tracked = await request(app)
      .get(`/api/orders/${placed.body.order_id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(tracked.body.status).toBe("DELIVERED");
    expect(tracked.body.history.map((entry: { status: string }) => entry.status)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]);

    const cancelDelivered = await request(app)
      .post(`/api/orders/${placed.body.order_id}/cancel`)
      .set("Authorization", `Bearer ${token}`)
      .send({});
    expect(cancelDelivered.status).toBe(409);
    expect(cancelDelivered.body.error).toBe("ORDER_NOT_CANCELLABLE");

    process.env.ORDER_ACCEPTED_AFTER_SECONDS = previous.accepted;
    process.env.ORDER_PREPARING_AFTER_SECONDS = previous.preparing;
    process.env.ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS = previous.out;
    process.env.ORDER_DELIVERED_AFTER_SECONDS = previous.delivered;
  });

  it("lets a valid eval token initialize /mcp and list tools", async () => {
    const evalResponse = await request(app).post("/api/eval/token").send({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    expect(evalResponse.status).toBe(200);
    const token = evalResponse.body.token as string;

    const unauthenticated = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0.0.1" } } }),
    });
    expect(unauthenticated.status).toBe(401);

    const client = new Client({ name: "twiggy-test-client", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    });
    await client.connect(transport);
    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name).sort();
    expect(names).toEqual(
      [
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "remove_from_cart",
        "replace_cart_item",
        "search_restaurants",
        "track_order",
        "update_cart",
        "view_cart",
      ].sort(),
    );

    const search = await client.callTool({
      name: "search_restaurants",
      arguments: { query: "Chaat Hub 1", limit: 5 },
    });
    expect(search.isError).toBeFalsy();
    const searchPayload = search.structuredContent as { ok: boolean; data: { restaurants: Array<{ id: string }> } };
    expect(searchPayload.ok).toBe(true);
    expect(searchPayload.data.restaurants[0]?.id).toBe("R001");

    const added = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0005", quantity: 1 },
    });
    expect(added.isError).toBeFalsy();

    const cart = await client.callTool({ name: "view_cart", arguments: {} });
    const cartPayload = cart.structuredContent as { ok: boolean; data: { total: number } };
    expect(cartPayload.data.total).toBe(286);

    await client.close();
  });
});

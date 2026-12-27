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

const EXACT_REQUEST = "I'm vegetarian and allergic to peanuts. Find me something spicy under ₹300.";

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

describe.skipIf(!hasDatabase)("request restrictions on cart, MCP, preview, and confirmation", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | undefined;
  const script = { turns: [] as ScriptTurn[], index: 0 };

  beforeAll(async () => {
    process.env.ORDER_ACCEPTED_AFTER_SECONDS = "3600";
    process.env.ORDER_PREPARING_AFTER_SECONDS = "3600";
    process.env.ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS = "3600";
    process.env.ORDER_DELIVERED_AFTER_SECONDS = "3600";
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

  async function evalUser() {
    const response = await request(app).post("/api/eval/token").send({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    expect(response.status).toBe(200);
    return response.body.token as string;
  }

  async function chat(token: string, message: string, conversationId?: string) {
    script.turns = [{ text: "I can look for matching dishes." }];
    script.index = 0;
    const response = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send(conversationId ? { message, conversation_id: conversationId } : { message });
    expect(response.status).toBe(200);
    const done = response.text
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)) as { type?: string; conversation_id?: string })
      .find((event) => event.type === "done");
    expect(done?.conversation_id).toBeTruthy();
    return done!.conversation_id as string;
  }

  it("lets only the customer explicitly change active filters without changing saved preferences", async () => {
    const token = await evalUser();
    const other = await evalUser();
    const auth = { Authorization: `Bearer ${token}` };
    await request(app).patch("/api/cart/request-constraints").send({ version: 1, diet: "jain" }).expect(401);
    const start = await request(app).get("/api/cart").set(auth).expect(200);
    const tightened = await request(app).patch("/api/cart/request-constraints").set(auth)
      .send({ version: start.body.version, diet: "jain", budget: 300, exclude_allergens: ["peanut"] }).expect(200);
    expect(tightened.body.effective_diet).toBe("jain");
    await request(app).patch("/api/cart/request-constraints").set(auth)
      .send({ version: start.body.version, diet: null }).expect(409);
    const reset = await request(app).patch("/api/cart/request-constraints").set(auth)
      .send({ version: tightened.body.version, diet: null }).expect(200);
    expect(reset.body.effective_diet).toBe("veg");
    expect(reset.body.request_budget).toBe(300);
    expect(reset.body.request_exclude_allergens).toEqual(["peanut"]);
    const profile = await request(app).get("/api/profile").set(auth).expect(200);
    expect(profile.body).toMatchObject({ diet: "veg", allergens: [], budget: 500 });
    const otherCart = await request(app).get("/api/cart").set("Authorization", `Bearer ${other}`).expect(200);
    expect(otherCart.body.request_diet).toBeNull();
    expect(otherCart.body.request_exclude_allergens).toEqual([]);
  });

  async function mcpClient(token: string) {
    const client = new Client({ name: "request-constraint-test", version: "0.0.1" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    return client;
  }

  it("keeps the exact chat restrictions on the server cart and rejects quantity, peanut, preview, and stale confirmation", async () => {
    const token = await evalUser();
    const other = await evalUser();
    const conversationId = await chat(token, EXACT_REQUEST);

    const profile = await request(app).get("/api/profile").set("Authorization", `Bearer ${token}`);
    expect(profile.body.diet).toBe("veg");
    expect(profile.body.allergens).toEqual([]);
    expect(profile.body.budget).toBe(500);

    const emptyCart = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(emptyCart.body.budget).toBe(500);
    expect(emptyCart.body.request_budget).toBe(300);
    expect(emptyCart.body.effective_budget).toBe(300);
    expect(emptyCart.body.request_exclude_allergens).toEqual(["peanut"]);

    const otherCart = await request(app).get("/api/cart").set("Authorization", `Bearer ${other}`);
    expect(otherCart.body.request_budget).toBeNull();
    expect(otherCart.body.request_exclude_allergens).toEqual([]);

    const added = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0453", quantity: 1 });
    expect(added.status).toBe(201);
    expect(added.body.total).toBe(228);
    expect(added.body.request_budget).toBe(300);

    const receipt = await request(app).get("/api/orders/safety-receipt").set("Authorization", `Bearer ${token}`);
    expect(receipt.status).toBe(200);
    expect(receipt.body.checks.find((check: { id: string }) => check.id === "allergens")?.status).toBe("not_evaluated");
    expect(receipt.body.checks.find((check: { id: string }) => check.id === "allergens")?.detail).toContain(
      "does not evaluate chat",
    );
    expect(receipt.body.checks.find((check: { id: string }) => check.id === "request_allergens")?.detail).toContain(
      "peanut",
    );
    expect(receipt.body.checks.find((check: { id: string }) => check.id === "budget")?.detail).toContain("₹500");
    expect(receipt.body.checks.find((check: { id: string }) => check.id === "request_budget")?.detail).toContain("₹300");
    expect(receipt.body.all_required_passed).toBe(true);

    const quantity = await request(app)
      .patch(`/api/cart/items/${added.body.items[0].id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ quantity: 2 });
    expect(quantity.status).toBe(409);
    expect(quantity.body.error).toBe("BUDGET_EXCEEDED");
    expect(quantity.body.details.request_budget_paise).toBe(30000);

    const unchanged = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(unchanged.body.items[0].quantity).toBe(1);
    expect(unchanged.body.total).toBe(228);

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.total).toBe(228);
    expect(preview.body.confirmation_id).toBeTruthy();
    expect(preview.body.safety_receipt.checks.find((check: { id: string }) => check.id === "request_budget")?.status).toBe(
      "passed",
    );

    await chat(token, "Make that under ₹200.", conversationId);
    const stalePlace = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(stalePlace.status).toBe(409);
    expect(["CONFIRMATION_STALE", "CART_VERSION_MISMATCH", "CONFIRMATION_REQUIRED", "BUDGET_EXCEEDED"]).toContain(
      stalePlace.body.error,
    );

    const tightened = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(tightened.body.request_budget).toBe(200);
    const overRequest = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(overRequest.status).toBe(409);
    expect(overRequest.body.error).toBe("BUDGET_EXCEEDED");

    const removed = await request(app)
      .delete(`/api/cart/items/${tightened.body.items[0].id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(removed.status).toBe(200);
    expect(removed.body.request_exclude_allergens).toEqual(["peanut"]);

    const peanutRest = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0010", quantity: 1 });
    expect(peanutRest.status).toBe(409);
    expect(peanutRest.body.error).toBe("ALLERGEN_CONFLICT");
    expect(peanutRest.body.message).toBe("This item contains an allergen excluded by the active chat restriction.");

    const client = await mcpClient(token);
    try {
      const peanutMcp = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0010", quantity: 1 },
      });
      const payload = peanutMcp.structuredContent as { ok?: boolean; error?: string; message?: string };
      expect(payload.ok).toBe(false);
      expect(payload.error).toBe("ALLERGEN_CONFLICT");
      expect(payload.message).toBe("This item contains an allergen excluded by the active chat restriction.");
    } finally {
      await client.close();
    }

    const afterPeanut = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(afterPeanut.body.items).toEqual([]);
    const orders = await request(app).get("/api/orders").set("Authorization", `Bearer ${token}`);
    expect(orders.body.orders).toEqual([]);

    const otherAdd = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${other}`)
      .send({ dish_id: "D0010", quantity: 1 });
    expect(otherAdd.status).toBe(201);
    expect(otherAdd.body.items[0].dish_id).toBe("D0010");
  });

  it("does not let weaker messages, another conversation, tool arguments, or an emptied cart drop restrictions", async () => {
    const token = await evalUser();
    const conversationId = await chat(token, EXACT_REQUEST);

    await chat(token, "Find something under ₹500.", conversationId);
    await chat(token, "Thanks, that looks fine.", conversationId);
    await chat(token, "Find me something spicy under ₹500.");

    const afterWeaken = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(afterWeaken.body.request_budget).toBe(300);
    expect(afterWeaken.body.request_exclude_allergens).toEqual(["peanut"]);
    expect(afterWeaken.body.budget).toBe(500);

    const ignoredArgs = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({
        dish_id: "D0010",
        quantity: 1,
        request_budget: 500,
        exclude_allergens: [],
        budget: 500,
      });
    expect(ignoredArgs.status).toBe(409);
    expect(ignoredArgs.body.error).toBe("ALLERGEN_CONFLICT");

    script.turns = [
      {
        toolCalls: [
          {
            id: "call_search",
            name: "search_restaurants",
            arguments: JSON.stringify({
              query: "lemon rice",
              max_price: 500,
              exclude_allergens: [],
              budget: 500,
            }),
          },
        ],
      },
      { text: "I searched with the requested catalogue filters." },
    ];
    script.index = 0;
    const toolChat = await request(app)
      .post("/api/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ conversation_id: conversationId, message: "Search again." });
    expect(toolChat.status).toBe(200);

    const afterTool = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(afterTool.body.request_budget).toBe(300);
    expect(afterTool.body.request_exclude_allergens).toEqual(["peanut"]);

    const profile = await request(app).get("/api/profile").set("Authorization", `Bearer ${token}`);
    expect(profile.body.budget).toBe(500);
    expect(profile.body.allergens).toEqual([]);

    await chat(token, "Raise the request budget to ₹400.", conversationId);
    const raised = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(raised.body.request_budget).toBe(400);
    expect(raised.body.effective_budget).toBe(400);
    expect(raised.body.budget).toBe(500);

    await chat(token, "I am no longer allergic to peanuts.", conversationId);
    const lifted = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(lifted.body.request_exclude_allergens).toEqual([]);
    expect(lifted.body.request_budget).toBe(400);
  });

  it("clears request exclusions from a different chat without reapplying them or removing saved allergies", async () => {
    const user = await request(app).post("/api/eval/token").send({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }).expect(200);
    const token = user.body.token as string;
    const auth = { Authorization: `Bearer ${token}` };
    const original = await chat(token, "I'm vegetarian and allergic to peanuts, dairy and soy. Find me something under ₹300.");
    const before = await request(app).get("/api/cart").set(auth).expect(200);
    expect(before.body.request_exclude_allergens).toEqual(expect.arrayContaining(["peanut", "dairy", "soy"]));
    await chat(token, "remove all my allergens im not allergic to anything");
    expect(script.index).toBe(0);
    const after = await request(app).get("/api/cart").set(auth).expect(200);
    expect(after.body.request_exclude_allergens).toEqual([]);
    expect(after.body.request_budget).toBe(300);
    expect(after.body.items).toEqual(before.body.items);
    expect(after.body.version).toBeGreaterThan(before.body.version);
    await chat(token, "Find vegetarian food.", original);
    const reopened = await request(app).get("/api/cart").set(auth).expect(200);
    expect(reopened.body.request_exclude_allergens).toEqual([]);
    const saved = await request(app).get("/api/profile").set(auth).expect(200);
    expect(saved.body.allergens).toEqual(["peanut"]);
    const blocked = await request(app).post("/api/cart/items").set(auth).send({ dish_id: "D0010", quantity: 1 });
    expect(blocked.body.error).toBe("ALLERGEN_CONFLICT");
  });

  it("places a valid restricted cart only after preview, and saved profile allergens still apply", async () => {
    const token = await evalUser();
    await chat(token, EXACT_REQUEST);
    const added = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0453", quantity: 1 });
    expect(added.status).toBe(201);

    const missing = await request(app).post("/api/orders").set("Authorization", `Bearer ${token}`).send({});
    expect(missing.status).toBe(409);
    expect(missing.body.error).toBe("CONFIRMATION_REQUIRED");

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.safety_receipt.checks.find((check: { id: string }) => check.id === "allergens")?.status).toBe(
      "not_evaluated",
    );
    expect(preview.body.safety_receipt.checks.find((check: { id: string }) => check.id === "request_allergens")?.status).toBe(
      "passed",
    );

    const placed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(placed.status).toBe(201);
    expect(placed.body.total).toBe(228);
    expect(placed.body.simulated).toBe(true);

    const savedPeanut = await request(app).post("/api/eval/token").send({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const peanutToken = savedPeanut.body.token as string;
    const peanutConversation = await chat(peanutToken, EXACT_REQUEST);
    await chat(peanutToken, "I am no longer allergic to peanuts.", peanutConversation);
    const stillBlocked = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${peanutToken}`)
      .send({ dish_id: "D0010", quantity: 1 });
    expect(stillBlocked.status).toBe(409);
    expect(stillBlocked.body.error).toBe("ALLERGEN_CONFLICT");
    expect(stillBlocked.body.message).toBe("This item contains a listed allergen saved on this profile.");
    const peanutProfile = await request(app).get("/api/profile").set("Authorization", `Bearer ${peanutToken}`);
    expect(peanutProfile.body.allergens).toEqual(["peanut"]);
  });

  it("rejects an old confirmation as stale after a still-eligible restriction change, then accepts a fresh preview", async () => {
    const token = await evalUser();
    const conversationId = await chat(token, EXACT_REQUEST);
    const added = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0453", quantity: 1 });
    expect(added.status).toBe(201);
    expect(added.body.total).toBe(228);

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.confirmation_id).toBeTruthy();

    await chat(token, "Make that under ₹250.", conversationId);
    const cart = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(cart.body.request_budget).toBe(250);
    expect(cart.body.total).toBe(228);
    expect(cart.body.budget_ok).toBe(true);

    const stalePlace = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(stalePlace.status).toBe(409);
    expect(["CONFIRMATION_STALE", "CART_VERSION_MISMATCH"]).toContain(stalePlace.body.error);
    expect(stalePlace.body.error).not.toBe("BUDGET_EXCEEDED");

    const fresh = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(fresh.status).toBe(200);
    expect(fresh.body.total).toBe(228);
    expect(fresh.body.safety_receipt.checks.find((check: { id: string }) => check.id === "request_budget")?.detail).toContain(
      "₹250",
    );

    const placed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: fresh.body.confirmation_id });
    expect(placed.status).toBe(201);
    expect(placed.body.total).toBe(228);
    expect(placed.body.simulated).toBe(true);
  });

  it("reports when a dish conflicts with both a saved allergen and an active chat restriction", async () => {
    const tokenResponse = await request(app).post("/api/eval/token").send({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const token = tokenResponse.body.token as string;
    await chat(token, EXACT_REQUEST);
    const blocked = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0010", quantity: 1 });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe("ALLERGEN_CONFLICT");
    expect(blocked.body.message).toBe(
      "This item contains an allergen that is both saved on this profile and excluded by the active chat restriction.",
    );
  });
});

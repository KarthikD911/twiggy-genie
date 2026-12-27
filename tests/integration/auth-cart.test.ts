import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
import { createApp } from "../../apps/server/src/app.ts";

config({ path: resolve(process.cwd(), ".env") });

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim() && process.env.AUTH_SECRET?.trim());

describe.skipIf(!hasDatabase)("auth, isolation, and cart guardrails", () => {
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    // The app uses a shared postgres client for the process lifetime.
  });

  async function signup(email: string, diet: string, allergens: string[] = [], budget = 500) {
    const response = await request(app).post("/api/auth/signup").send({
      email,
      password: "correct-horse",
      display_name: "Test User",
      city: "Bengaluru",
      address: "Test address",
      diet,
      allergens,
      budget,
    });
    expect(response.status).toBe(201);
    return response.body.token as string;
  }

  it("creates a fresh eval user and returns only a token", async () => {
    const first = await request(app).post("/api/eval/token").send({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const second = await request(app).post("/api/eval/token").send({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    expect(first.status).toBe(200);
    expect(Object.keys(first.body)).toEqual(["token"]);
    expect(first.body.token).toBeTruthy();
    expect(second.body.token).not.toBe(first.body.token);

    const profile = await request(app).get("/api/profile").set("Authorization", `Bearer ${first.body.token}`);
    expect(profile.status).toBe(200);
    expect(profile.body.diet).toBe("veg");
    expect(profile.body.allergens).toEqual(["peanut"]);
    expect(profile.body.city).toBe("Bengaluru");
  });

  it("adds an allowed dish using the catalogue price", async () => {
    const token = await signup(`veg-${Date.now()}@example.invalid`, "veg", [], 500);
    const added = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0001", quantity: 1, price: 1, user_id: "someone-else" });
    expect(added.status).toBe(201);
    expect(added.body.items[0].dish_id).toBe("D0001");
    expect(added.body.items[0].unit_price).toBe(343);
    expect(added.body.total).toBe(343);
  });

  it("replaces a reviewed single-restaurant cart, rejects stale versions and preserves safety", async () => {
    const token = await signup(`switch-${Date.now()}@example.invalid`, "veg", ["peanut"], 500);
    const auth = `Bearer ${token}`;
    const added = await request(app).post("/api/cart/items").set("Authorization", auth).send({ dish_id: "D0001", quantity: 1 });
    expect(added.status).toBe(201);
    const path = `/api/cart/items/${added.body.items[0].id}/replace`;
    const replace = (dish_id: string, expected_cart_version: number) => request(app).post(path).set("Authorization", auth).send({ dish_id, quantity: 1, expected_cart_version });
    const stale = await replace("D0453", added.body.version - 1);
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe("CART_VERSION_MISMATCH");
    const unsafe = await replace("D0010", added.body.version);
    expect(unsafe.status).toBe(409);
    expect(unsafe.body.error).toBe("ALLERGEN_CONFLICT");
    const unchanged = await request(app).get("/api/cart").set("Authorization", auth);
    expect(unchanged.body.items[0].dish_id).toBe("D0001");
    const switched = await replace("D0453", added.body.version);
    expect(switched.status).toBe(200);
    expect(switched.body.items).toHaveLength(1);
    expect(switched.body.items[0].dish_id).toBe("D0453");
    expect(switched.body.total).toBe(228);
    expect(switched.body.version).toBeGreaterThan(added.body.version);
  });

  it("blocks diet, allergen, closed-restaurant, quantity, and budget violations", async () => {
    const vegToken = await signup(`guard-veg-${Date.now()}@example.invalid`, "veg", ["peanuts"], 300);
    const jainToken = await signup(`guard-jain-${Date.now()}@example.invalid`, "jain", [], 500);
    const eggToken = await signup(`guard-egg-${Date.now()}@example.invalid`, "eggetarian", ["egg"], 500);

    const nonveg = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${vegToken}`)
      .send({ dish_id: "D0002", quantity: 1 });
    expect(nonveg.status).toBe(409);
    expect(nonveg.body.error).toBe("DIET_VIOLATION");

    const peanut = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${vegToken}`)
      .send({ dish_id: "D0010", quantity: 1 });
    expect(peanut.status).toBe(409);
    expect(peanut.body.error).toBe("ALLERGEN_CONFLICT");

    const jain = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${jainToken}`)
      .send({ dish_id: "D0001", quantity: 1 });
    expect(jain.status).toBe(409);
    expect(jain.body.error).toBe("DIET_VIOLATION");

    const egg = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${eggToken}`)
      .send({ dish_id: "D0056", quantity: 1 });
    expect(egg.status).toBe(409);
    expect(egg.body.error).toBe("ALLERGEN_CONFLICT");

    const closed = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${vegToken}`)
      .send({ dish_id: "D0301", quantity: 1 });
    expect(closed.status).toBe(409);
    expect(closed.body.error).toBe("RESTAURANT_CLOSED");

    const quantity = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${vegToken}`)
      .send({ dish_id: "D0001", quantity: 0 });
    expect(quantity.status).toBe(400);

    const budget = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${vegToken}`)
      .send({ dish_id: "D0001", quantity: 1 });
    expect(budget.status).toBe(409);
    expect(budget.body.error).toBe("BUDGET_EXCEEDED");
  });

  it("prevents one user from changing another user's cart", async () => {
    const ownerToken = await signup(`owner-${Date.now()}@example.invalid`, "nonveg", [], 1000);
    const otherToken = await signup(`other-${Date.now()}@example.invalid`, "nonveg", [], 1000);

    const added = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ dish_id: "D0002", quantity: 1 });
    expect(added.status).toBe(201);
    const itemId = added.body.items[0].id as string;

    const stolenView = await request(app).get("/api/cart").set("Authorization", `Bearer ${otherToken}`);
    expect(stolenView.status).toBe(200);
    expect(stolenView.body.items).toEqual([]);

    const stolenPatch = await request(app)
      .patch(`/api/cart/items/${itemId}`)
      .set("Authorization", `Bearer ${otherToken}`)
      .send({ quantity: 2 });
    expect(stolenPatch.status).toBe(404);

    const stolenDelete = await request(app)
      .delete(`/api/cart/items/${itemId}`)
      .set("Authorization", `Bearer ${otherToken}`);
    expect(stolenDelete.status).toBe(404);

    const ownerView = await request(app).get("/api/cart").set("Authorization", `Bearer ${ownerToken}`);
    expect(ownerView.body.items).toHaveLength(1);
    expect(ownerView.body.items[0].quantity).toBe(1);
  });

  it("rejects unauthenticated cart access", async () => {
    const response = await request(app).get("/api/cart");
    expect(response.status).toBe(401);
    expect(response.body.error).toBe("UNAUTHORIZED");
  });
});

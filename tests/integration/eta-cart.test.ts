import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
import { CITY_CENTERS } from "@twiggy/shared";
import { createApp } from "../../apps/server/src/app.ts";
import { dishDeliveryEtaMinutes } from "../../apps/server/src/commerce/eta.ts";

config({ path: resolve(process.cwd(), ".env") });

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim() && process.env.AUTH_SECRET?.trim());

describe.skipIf(!hasDatabase)("dish and cart ETA", () => {
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    // Shared database client stays open for the process lifetime.
  });

  async function evalToken() {
    const response = await request(app).post("/api/eval/token").send({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    expect(response.status).toBe(200);
    return response.body.token as string;
  }

  it("uses each dish preparation time and the cart maximum", async () => {
    const token = await evalToken();
    const restaurants = await request(app).get("/api/restaurants").query({ city: "Bengaluru", limit: 50 });
    const restaurant = (restaurants.body.restaurants as Array<{ id: string; lat: number; lng: number }>).find(
      (row) => row.id === "R001",
    );
    expect(restaurant).toBeTruthy();

    const menu = await request(app).get("/api/restaurants/R001/menu").set("Authorization", `Bearer ${token}`);
    expect(menu.status).toBe(200);
    const dishes = menu.body.dishes as Array<{
      id: string;
      prep_minutes: number;
      delivery_eta_minutes: number;
    }>;
    expect(dishes.length).toBeGreaterThan(1);

    const user = CITY_CENTERS.Bengaluru;
    for (const dish of dishes) {
      expect(dish.delivery_eta_minutes).toBe(
        dishDeliveryEtaMinutes(
          dish.prep_minutes,
          { latitude: restaurant!.lat, longitude: restaurant!.lng },
          { latitude: user.latitude, longitude: user.longitude },
        ),
      );
    }

    const first = dishes[0]!;
    const second = dishes.find((dish) => dish.prep_minutes !== first.prep_minutes) ?? dishes[1]!;

    const addFirst = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: first.id, quantity: 1 });
    expect(addFirst.status).toBe(201);
    expect(addFirst.body.delivery_eta_minutes).toBe(first.delivery_eta_minutes);

    const addSecond = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: second.id, quantity: 1 });
    expect(addSecond.status).toBe(201);
    expect(addSecond.body.delivery_eta_minutes).toBe(Math.max(first.delivery_eta_minutes, second.delivery_eta_minutes));

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.delivery_eta_minutes).toBe(addSecond.body.delivery_eta_minutes);
  });

  it("applies a 30-minute constraint to dish ETAs", async () => {
    const token = await evalToken();
    const ranked = await request(app)
      .post("/api/smart-basket")
      .set("Authorization", `Bearer ${token}`)
      .send({ query: "dosa", max_eta_minutes: 30, limit: 5 });
    expect(ranked.status).toBe(200);
    for (const dish of ranked.body.recommendations as Array<{ delivery_eta_minutes: number }>) {
      expect(dish.delivery_eta_minutes).toBeLessThanOrEqual(30);
    }

    const menu = await request(app)
      .get("/api/restaurants/R001/menu")
      .query({ max_eta_minutes: 30 })
      .set("Authorization", `Bearer ${token}`);
    if (menu.status === 200) {
      for (const dish of menu.body.dishes as Array<{ delivery_eta_minutes: number }>) {
        expect(dish.delivery_eta_minutes).toBeLessThanOrEqual(30);
      }
    } else {
      expect(menu.body.error).toBe("ETA_CONSTRAINT_UNMET");
    }
  });
});

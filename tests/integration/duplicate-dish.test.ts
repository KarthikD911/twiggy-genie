import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
import { CITY_CENTERS } from "@twiggy/shared";
import { createApp } from "../../apps/server/src/app.ts";
import { dishDeliveryEtaMinutes } from "../../apps/server/src/commerce/eta.ts";

config({ path: resolve(process.cwd(), ".env") });

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim() && process.env.AUTH_SECRET?.trim());

describe.skipIf(!hasDatabase)("duplicate dish IDs", () => {
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    // Shared database client stays open for the process lifetime.
  });

  async function jainToken() {
    const response = await request(app).post("/api/eval/token").send({
      diet: "jain",
      allergens: [],
      city: "Mumbai",
      budget: 1000,
    });
    expect(response.status).toBe(200);
    return response.body.token as string;
  }

  it("keeps price, allergens, diet, and ETA tied to the selected dish ID", async () => {
    const token = await jainToken();
    const menu = await request(app).get("/api/restaurants/R014/menu").set("Authorization", `Bearer ${token}`);
    expect(menu.status).toBe(200);
    const dishes = menu.body.dishes as Array<{
      id: string;
      name: string;
      price: number;
      veg_type: string;
      jain_friendly: boolean;
      allergens: string[];
      prep_minutes: number;
      delivery_eta_minutes: number;
    }>;
    const first = dishes.find((dish) => dish.id === "D0333");
    const second = dishes.find((dish) => dish.id === "D0338");
    expect(first?.name).toBe("Quinoa Salad (Regular)");
    expect(second?.name).toBe("Quinoa Salad (Regular)");
    expect(first?.price).toBe(273);
    expect(second?.price).toBe(273);
    expect(first?.allergens).toEqual(["tree_nut"]);
    expect(second?.allergens).toEqual(["tree_nut"]);
    expect(first?.veg_type).toBe("veg");
    expect(second?.jain_friendly).toBe(true);
    expect(first?.prep_minutes).toBe(15);
    expect(second?.prep_minutes).toBe(20);

    const restaurant = menu.body.restaurant as { lat?: number; lng?: number };
    const restaurants = await request(app).get("/api/restaurants").query({ city: "Mumbai", limit: 50 });
    const r014 = (restaurants.body.restaurants as Array<{ id: string; lat: number; lng: number }>).find(
      (row) => row.id === "R014",
    );
    expect(r014).toBeTruthy();
    const user = CITY_CENTERS.Mumbai;
    expect(first?.delivery_eta_minutes).toBe(
      dishDeliveryEtaMinutes(
        15,
        { latitude: r014!.lat, longitude: r014!.lng },
        { latitude: user.latitude, longitude: user.longitude },
      ),
    );
    expect(second?.delivery_eta_minutes).toBe(
      dishDeliveryEtaMinutes(
        20,
        { latitude: r014!.lat, longitude: r014!.lng },
        { latitude: user.latitude, longitude: user.longitude },
      ),
    );
    expect(first?.delivery_eta_minutes).not.toBe(second?.delivery_eta_minutes);
    expect(restaurant).toBeTruthy();

    const addFirst = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dish_id: "D0333", quantity: 1 });
    expect(addFirst.status).toBe(201);
    expect(addFirst.body.items[0].dish_id).toBe("D0333");
    expect(addFirst.body.items[0].unit_price).toBe(first?.price);
    expect(addFirst.body.items[0].allergens).toEqual(first?.allergens);
    expect(addFirst.body.items[0].veg_type).toBe("veg");
    expect(addFirst.body.items[0].jain_friendly).toBe(true);
    expect(addFirst.body.delivery_eta_minutes).toBe(first?.delivery_eta_minutes);

    const otherToken = await jainToken();
    const addSecond = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${otherToken}`)
      .send({ dish_id: "D0338", quantity: 1 });
    expect(addSecond.status).toBe(201);
    expect(addSecond.body.items[0].dish_id).toBe("D0338");
    expect(addSecond.body.items[0].unit_price).toBe(second?.price);
    expect(addSecond.body.items[0].allergens).toEqual(second?.allergens);
    expect(addSecond.body.delivery_eta_minutes).toBe(second?.delivery_eta_minutes);
  });
});

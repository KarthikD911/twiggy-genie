import { describe, expect, it } from "vitest";
import { cartDeliveryEtaMinutes, dishDeliveryEtaMinutes } from "../../apps/server/src/commerce/eta.ts";

const restaurant = { latitude: 12.9716, longitude: 77.5946 };
const user = { latitude: 12.9716, longitude: 77.5946 };

describe("shared ETA service", () => {
  it("uses one dish preparation time for a dish card", () => {
    expect(dishDeliveryEtaMinutes(20, restaurant, user)).toBe(25);
    expect(dishDeliveryEtaMinutes(8, restaurant, user)).toBe(13);
  });

  it("uses the longest cart preparation time rather than summing items", () => {
    expect(cartDeliveryEtaMinutes([8, 20], restaurant, user)).toBe(25);
    expect(cartDeliveryEtaMinutes([8], restaurant, user)).toBe(13);
    expect(cartDeliveryEtaMinutes([], restaurant, user)).toBeNull();
  });
});

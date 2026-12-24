import { describe, expect, it } from "vitest";
import { deliveryEtaMinutes, haversineKm } from "@twiggy/shared";

describe("delivery ETA", () => {
  it("uses the documented travel formula", () => {
    const distance = haversineKm(12.9716, 77.5946, 12.9716, 77.5946);
    expect(distance).toBe(0);
    expect(deliveryEtaMinutes(20, 12.9716, 77.5946, 12.9716, 77.5946)).toBe(25);
  });
});

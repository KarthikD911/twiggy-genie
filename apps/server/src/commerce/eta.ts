import { deliveryEtaMinutes } from "@twiggy/shared";

export type EtaPoint = {
  latitude: number;
  longitude: number;
};

export function dishDeliveryEtaMinutes(
  prepMinutes: number,
  restaurant: EtaPoint,
  user: EtaPoint,
): number {
  return deliveryEtaMinutes(prepMinutes, restaurant.latitude, restaurant.longitude, user.latitude, user.longitude);
}

export function cartDeliveryEtaMinutes(
  prepMinutes: number[],
  restaurant: EtaPoint,
  user: EtaPoint,
): number | null {
  if (prepMinutes.length === 0) return null;
  const maxPrep = prepMinutes.reduce((max, value) => Math.max(max, value), 0);
  return dishDeliveryEtaMinutes(maxPrep, restaurant, user);
}

export function travelOnlyEtaMinutes(restaurant: EtaPoint, user: EtaPoint): number {
  return dishDeliveryEtaMinutes(0, restaurant, user);
}

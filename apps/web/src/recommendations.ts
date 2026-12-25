import type { Recommendation } from "./types";

export function visibleOrderingRecommendations(items: Recommendation[]): Recommendation[] {
  return items.filter((item) => item.is_open === true);
}

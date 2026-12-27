// Local presentation assets only. Never use an image to infer catalogue
// facts, food safety, restaurant identity, or the actual portion served.
export type DishImage = { src: string; kind: "ai" | "photo" };

const files = import.meta.glob<string>("./assets/dishes/*/*.webp", {
  eager: true, query: "?url", import: "default",
});
const images = new Map<string, DishImage>();
for (const [path, src] of Object.entries(files)) {
  const match = path.match(/\/(ai|photo)\/([^/]+)\.webp$/);
  if (match) images.set(match[2]!, { src, kind: match[1] === "ai" ? "ai" : "photo" });
}

// Strip only catalogue portion labels. Preserve dish-defining qualifiers
// (e.g. Coastal, Mysore, Egg, Chicken). No fuzzy or category substitution.
export function dishImageKey(name: string): string {
  return name.normalize("NFKC").trim()
    .replace(/\s*\((?:regular|large|combo|special)\)\s*$/i, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function getDishImage(name: string): DishImage | undefined {
  return images.get(dishImageKey(name));
}

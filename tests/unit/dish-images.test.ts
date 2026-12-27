import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadCanonicalDataset } from "../../packages/database/src/dataset.ts";
import { dishImageKey, getDishImage } from "../../apps/web/src/dish-images";
import { DishPhoto } from "../../apps/web/src/components/DishPhoto";

describe("exact dish imagery", () => {
  it("covers the complete canonical catalogue with 46 distinct image assets", () => {
    const { dishes } = loadCanonicalDataset();
    const keys = new Set(dishes.map(dish => dishImageKey(dish.name)));
    const images = dishes.map(dish => getDishImage(dish.name));
    expect(dishes).toHaveLength(3000);
    expect(keys.size).toBe(46);
    expect(images.every(Boolean)).toBe(true);
    expect(new Set(images.map(image => image?.src)).size).toBe(46);
    const photos = new Map(dishes.map(dish => [dishImageKey(dish.name), getDishImage(dish.name)?.kind]));
    expect([...photos.values()].filter(kind => kind === "ai")).toHaveLength(31);
    expect([...photos.values()].filter(kind => kind === "photo")).toHaveLength(15);
  });

  it("keeps distinct dietary and preparation variants separate, sharing only portion variants", () => {
    expect(getDishImage("Masala Dosa (Large)")).toEqual(getDishImage("Masala Dosa (Regular)"));
    expect(getDishImage("Mysore Masala Dosa")?.src).not.toEqual(getDishImage("Masala Dosa")?.src);
    expect(getDishImage("Egg Biryani")?.src).not.toEqual(getDishImage("Veg Dum Biryani")?.src);
    expect(getDishImage("Paneer Biryani")?.src).not.toEqual(getDishImage("Kadai Paneer")?.src);
    expect(getDishImage("Veg Thali (Coastal) (Combo)")).toBeDefined();
    expect(getDishImage("Veg Thali")).toBeUndefined();
    expect(getDishImage("Sushi")).toBeUndefined();
    expect(getDishImage("Unknown chicken biryani")).toBeUndefined();
  });

  it("labels provenance and keeps unknown dish images honest on both card layouts", () => {
    const render = (name: string, compact = false) => renderToStaticMarkup(createElement(DishPhoto, { name, compact }));
    expect(render("Masala Dosa")).toContain("Illustrative photo");
    expect(render("Egg Biryani", true)).toContain("AI illustration");
    expect(render("Egg Biryani", true)).toContain("not a photo of the actual restaurant dish");
    expect(render("Egg Biryani")).toContain('loading="lazy"');
    expect(render("Sushi")).toContain("No photo available");
    expect(render("Sushi", true)).not.toContain("<img");
  });
});

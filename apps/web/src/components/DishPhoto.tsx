import { useState } from "react";
import { getDishImage } from "../dish-images";

export function DishPhoto({ name, compact = false }: { name: string; compact?: boolean }) {
  const image = getDishImage(name);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!image || failedSrc === image.src) {
    return <div className={compact ? "genie-dish-placeholder" : "discover-photo-placeholder"} aria-label="Dish photo unavailable">
      <span aria-hidden="true">{compact ? "✦" : "♨"}</span><small>{compact ? "No photo" : "No photo available"}</small>
    </div>;
  }
  const label = image.kind === "ai" ? "AI illustration" : "Illustrative photo";
  return <div className={`dish-asset ${compact ? "genie-dish-photo" : "dish-photo"}`}>
    <img src={image.src} alt={`${label} of ${name}; not a photo of the actual restaurant dish`}
      loading="lazy" decoding="async" onError={() => setFailedSrc(image.src)} />
    <span className="dish-asset-label" title="Illustrative only. Actual portions and ingredients may differ.">{label}</span>
  </div>;
}

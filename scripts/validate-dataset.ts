import { validateDataset } from "../packages/database/src/dataset.ts";

const result = validateDataset();

console.log(`Restaurants: ${result.restaurantCount}`);
console.log(`Dishes: ${result.dishCount}`);
console.log(`Spice level 0 dishes: ${result.spiceLevelZeroCount}`);

for (const warning of result.warnings) {
  console.log(`Warning: ${warning}`);
}

if (!result.ok) {
  console.error("Dataset validation failed:");
  for (const error of result.errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log("Dataset validation passed. Original IDs such as R001 and D0001 are present.");

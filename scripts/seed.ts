import { config } from "dotenv";
import { resolve } from "node:path";
import { findRepoRoot } from "../packages/database/src/paths.ts";
import { seedCatalogue } from "../packages/database/src/seed.ts";

const repoRoot = findRepoRoot();
config({ path: resolve(repoRoot, ".env") });

const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env and add a PostgreSQL connection string.");
  process.exit(1);
}

const result = await seedCatalogue(connectionString);
console.log(`Seed complete. Restaurants: ${result.restaurantCount}. Dishes: ${result.dishCount}.`);
console.log("Re-running this command updates existing rows by original ID and does not duplicate the catalogue.");

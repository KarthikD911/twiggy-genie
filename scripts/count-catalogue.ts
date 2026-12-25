import { config } from "dotenv";
import { resolve } from "node:path";
import { createDatabase } from "../packages/database/src/client.ts";

config({ path: resolve(process.cwd(), ".env") });

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  process.stdout.write(`${JSON.stringify({ database: "missing" })}\n`);
  process.exit(1);
}

const { client } = createDatabase(url);
const restaurants = await client`select count(*)::int as n from restaurants`;
const dishes = await client`select count(*)::int as n from dishes`;
const r001 = await client`select id from restaurants where id = ${"R001"}`;
const d0001 = await client`select id from dishes where id = ${"D0001"}`;
process.stdout.write(
  `${JSON.stringify({
    restaurants: restaurants[0]?.n ?? 0,
    dishes: dishes[0]?.n ?? 0,
    r001: r001.length === 1,
    d0001: d0001.length === 1,
  })}\n`,
);
await client.end();

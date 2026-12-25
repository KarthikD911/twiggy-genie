import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../../apps/server/src/app.ts";

config({ path: resolve(process.cwd(), ".env") });

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim() && process.env.AUTH_SECRET?.trim());

describe.skipIf(!hasDatabase)("restaurant search name filters", () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    app = await createApp();
    const server = createServer(app);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("The test server did not bind a TCP port.");
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
    closeServer = () =>
      new Promise((resolveClose, reject) => {
        server.close((error) => (error ? reject(error) : resolveClose()));
      });
  });

  afterAll(async () => {
    await closeServer?.();
  });

  async function evalToken() {
    const response = await request(app).post("/api/eval/token").send({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    expect(response.status).toBe(200);
    return response.body.token as string;
  }

  async function mcpSearch(token: string, args: Record<string, unknown>) {
    const client = new Client({ name: "restaurant-search-test", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: "search_restaurants", arguments: args });
      const payload = result.structuredContent as {
        ok: boolean;
        data: { restaurants: Array<{ id: string; name: string; city: string; is_open: boolean; ordering_available?: boolean }> };
      };
      expect(payload.ok).toBe(true);
      return payload.data.restaurants;
    } finally {
      await client.close();
    }
  }

  it("returns the exact open restaurant and does not treat a closed or missing name as a city listing", async () => {
    const open = await request(app).get("/api/restaurants").query({ q: "Chaat Hub 1", city: "Bengaluru" });
    expect(open.status).toBe(200);
    expect(open.body.restaurants).toHaveLength(1);
    expect(open.body.restaurants[0]).toMatchObject({
      id: "R001",
      name: "Chaat Hub 1",
      city: "Bengaluru",
      is_open: true,
      ordering_available: true,
    });

    const aliased = await request(app).get("/api/restaurants").query({ query: "Chaat Hub 1", city: "Bengaluru" });
    expect(aliased.status).toBe(200);
    expect(aliased.body.restaurants.map((row: { id: string }) => row.id)).toEqual(["R001"]);

    const closedDefault = await request(app).get("/api/restaurants").query({ q: "Spice Junction 13", city: "Bengaluru" });
    expect(closedDefault.status).toBe(200);
    expect(closedDefault.body.restaurants).toEqual([]);
    expect(closedDefault.body.total).toBe(0);

    const missing = await request(app).get("/api/restaurants").query({ q: "No Such Restaurant ZZZ", city: "Bengaluru" });
    expect(missing.status).toBe(200);
    expect(missing.body.restaurants).toEqual([]);

    const unknown = await request(app).get("/api/restaurants").query({ city: "Bengaluru", not_a_filter: "1" });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toBe("INVALID_QUERY");

    const matching = await request(app)
      .get("/api/restaurants")
      .query({ q: "Chaat Hub 1", query: "Chaat Hub 1", city: "Bengaluru" });
    expect(matching.status).toBe(200);
    expect(matching.body.restaurants.map((row: { id: string }) => row.id)).toEqual(["R001"]);

    const conflict = await request(app)
      .get("/api/restaurants")
      .query({ q: "Chaat Hub 1", query: "Spice Junction 13", city: "Bengaluru" });
    expect(conflict.status).toBe(400);
    expect(conflict.body.error).toBe("INVALID_QUERY");
    expect(String(conflict.body.message)).toContain("q and query must match when both are provided.");
    expect(conflict.body.restaurants).toBeUndefined();
  });

  it("keeps closed discovery explicit and marks the restaurant unavailable for ordering", async () => {
    const closed = await request(app)
      .get("/api/restaurants")
      .query({ query: "Spice Junction 13", city: "Bengaluru", is_open: "false" });
    expect(closed.status).toBe(200);
    expect(closed.body.restaurants).toHaveLength(1);
    expect(closed.body.restaurants[0]).toMatchObject({
      id: "R013",
      name: "Spice Junction 13",
      city: "Bengaluru",
      is_open: false,
      ordering_available: false,
    });
    expect(String(closed.body.restaurants[0].availability_note)).toContain("cannot be treated as an ordering choice");

    const wrongCity = await request(app)
      .get("/api/restaurants")
      .query({ q: "Spice Junction 13", city: "Mumbai", is_open: "false" });
    expect(wrongCity.status).toBe(200);
    expect(wrongCity.body.restaurants).toEqual([]);
  });

  it("keeps HTTP and MCP restaurant IDs aligned for equivalent name, city, and open filters", async () => {
    const token = await evalToken();

    const httpOpen = await request(app).get("/api/restaurants").query({ query: "Chaat Hub 1", city: "Bengaluru" });
    const mcpOpen = await mcpSearch(token, { query: "Chaat Hub 1", city: "Bengaluru" });
    expect(httpOpen.body.restaurants.map((row: { id: string }) => row.id)).toEqual(["R001"]);
    expect(mcpOpen.map((row) => row.id)).toEqual(["R001"]);
    expect(mcpOpen.every((row) => row.is_open && row.ordering_available !== false)).toBe(true);

    const httpClosed = await request(app).get("/api/restaurants").query({ query: "Spice Junction 13", city: "Bengaluru" });
    const mcpClosed = await mcpSearch(token, { query: "Spice Junction 13", city: "Bengaluru" });
    expect(httpClosed.body.restaurants).toEqual([]);
    expect(mcpClosed).toEqual([]);

    const httpMissing = await request(app).get("/api/restaurants").query({ q: "No Such Restaurant ZZZ", city: "Bengaluru" });
    const mcpMissing = await mcpSearch(token, { query: "No Such Restaurant ZZZ", city: "Bengaluru" });
    expect(httpMissing.body.restaurants).toEqual([]);
    expect(mcpMissing).toEqual([]);

    const httpDiscovery = await request(app)
      .get("/api/restaurants")
      .query({ q: "Spice Junction 13", city: "Bengaluru", is_open: "false" });
    const mcpDiscovery = await mcpSearch(token, {
      query: "Spice Junction 13",
      city: "Bengaluru",
      is_open: false,
    });
    expect(httpDiscovery.body.restaurants.map((row: { id: string }) => row.id)).toEqual(["R013"]);
    expect(mcpDiscovery.map((row) => row.id)).toEqual(["R013"]);
    expect(httpDiscovery.body.restaurants[0].ordering_available).toBe(false);
    expect(mcpDiscovery[0]?.ordering_available).toBe(false);
  });
});

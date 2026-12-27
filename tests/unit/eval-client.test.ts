import { afterEach, expect, it, vi } from "vitest";
import { chatTurn, getCart, getOrders } from "../../scripts/eval/client.ts";

afterEach(() => vi.unstubAllGlobals());

it("does not mistake failed reads for empty carts or orders", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  await expect(getCart("http://localhost", "fixture")).rejects.toThrow("HTTP 503");
  await expect(getOrders("http://localhost", "fixture")).rejects.toThrow("HTTP 503");
});

it("recognizes quota failure and interrupted streams", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 429 })));
  await expect(chatTurn("http://localhost", "fixture", "test")).rejects.toThrow("HTTP 429");
  vi.stubGlobal("fetch", vi.fn(async () => new Response('data: {"type":"token","text":"partial"}\r\n\r\n')));
  await expect(chatTurn("http://localhost", "fixture", "test")).rejects.toThrow("terminal event");
});

it("decodes CRLF-delimited completed streams", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response('data: {"type":"done","message":"ok","status":"RECOMMENDING"}\r\n\r\n')));
  expect((await chatTurn("http://localhost", "fixture", "test")).assistant).toBe("ok");
});

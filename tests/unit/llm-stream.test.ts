import { describe, expect, it } from "vitest";
import { AppError } from "../../apps/server/src/errors.ts";
import {
  createOpenAiCompatibleProvider,
  PROVIDER_BASE_URLS,
  resolveLlmBaseUrl,
} from "../../apps/server/src/genie/llm.ts";
import { readProviderErrorMessage, sanitizeProviderText } from "../../apps/server/src/genie/provider-error.ts";
import {
  buildChatCompletionsBody,
  readOpenAiCompatibleStream,
  ToolCallAssembler,
} from "../../apps/server/src/genie/openai-stream.ts";

function sseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

function sseLines(payloads: unknown[]): string {
  return `${payloads.map((payload) => `data: ${JSON.stringify(payload)}`).join("\n")}\ndata: [DONE]\n`;
}

async function readFixture(payloads: unknown[]) {
  const tokens: string[] = [];
  const result = await readOpenAiCompatibleStream(sseStream([sseLines(payloads)]), (text) => tokens.push(text));
  return { result, tokens };
}

const SEARCH_SIGNATURE = {
  google: {
    thought_signature: "sig-search-exact",
  },
};

const MENU_SIGNATURE = {
  google: {
    thought_signature: "sig-menu-exact",
  },
};

describe("LLM provider configuration", () => {
  it("keeps existing OpenAI-compatible base URLs and adds Gemini", () => {
    expect(resolveLlmBaseUrl("openai", "")).toBe("https://api.openai.com/v1");
    expect(resolveLlmBaseUrl("groq", "")).toBe("https://api.groq.com/openai/v1");
    expect(resolveLlmBaseUrl("openrouter", "")).toBe("https://openrouter.ai/api/v1");
    expect(resolveLlmBaseUrl("gemini", "")).toBe(PROVIDER_BASE_URLS.gemini);
    expect(resolveLlmBaseUrl("openai-compatible", "")).toBe("");
    expect(resolveLlmBaseUrl("gemini", "https://example.test/v1/")).toBe("https://example.test/v1");
  });
});

describe("OpenAI-compatible request bodies", () => {
  it("replays thought signatures exactly and sends tool-result names", () => {
    const body = buildChatCompletionsBody({
      model: "gemini-helium",
      tools: [
        {
          name: "search_restaurants",
          description: "Search restaurants",
          parameters: { type: "object", properties: {} },
        },
      ],
      messages: [
        { role: "user", content: "Find a dosa" },
        {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              id: "function-call-1",
              name: "search_restaurants",
              arguments: "{\"city\":\"Bengaluru\"}",
              extra_content: SEARCH_SIGNATURE,
            },
          ],
        },
        {
          role: "tool",
          name: "search_restaurants",
          tool_call_id: "function-call-1",
          content: "{\"ok\":true}",
        },
      ],
    });

    const messages = body.messages as Array<Record<string, unknown>>;
    const assistant = messages[1];
    const tool = messages[2];
    expect(assistant?.tool_calls).toEqual([
      {
        id: "function-call-1",
        type: "function",
        function: { name: "search_restaurants", arguments: "{\"city\":\"Bengaluru\"}" },
        extra_content: SEARCH_SIGNATURE,
      },
    ]);
    expect(tool).toEqual({
      role: "tool",
      name: "search_restaurants",
      tool_call_id: "function-call-1",
      content: "{\"ok\":true}",
    });
  });

  it("does not invent extra_content for providers that did not return it", () => {
    const body = buildChatCompletionsBody({
      model: "gpt-4.1-mini",
      tools: [],
      messages: [
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "call_1", name: "view_cart", arguments: "{}" }],
        },
      ],
    });
    const messages = body.messages as Array<{ tool_calls?: Array<Record<string, unknown>> }>;
    expect(messages[0]?.tool_calls?.[0]).toEqual({
      id: "call_1",
      type: "function",
      function: { name: "view_cart", arguments: "{}" },
    });
    expect(messages[0]?.tool_calls?.[0]).not.toHaveProperty("extra_content");
  });
});

describe("streamed tool-call assembly", () => {
  it("assembles a normal OpenAI indexed stream", async () => {
    const { result, tokens } = await readFixture([
      { choices: [{ delta: { content: "Looking" } }] },
      {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, id: "call_1", function: { name: "view_cart", arguments: "" } }],
            },
          },
        ],
      },
      {
        choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "{}" } }] } }],
      },
    ]);
    expect(tokens).toEqual(["Looking"]);
    expect(result.toolCalls).toEqual([{ id: "call_1", name: "view_cart", arguments: "{}" }]);
  });

  it("keeps a Gemini thought signature from a stream without indices", async () => {
    const { result } = await readFixture([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  id: "function-call-1",
                  type: "function",
                  extra_content: SEARCH_SIGNATURE,
                  function: { name: "search_restaurants", arguments: "{\"city\":\"Bengaluru\"}" },
                },
              ],
            },
          },
        ],
      },
    ]);
    expect(result.toolCalls).toEqual([
      {
        id: "function-call-1",
        name: "search_restaurants",
        arguments: "{\"city\":\"Bengaluru\"}",
        extra_content: SEARCH_SIGNATURE,
      },
    ]);
  });

  it("assembles sequential multi-step Gemini calls across turns", async () => {
    const first = await readFixture([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  id: "function-call-1",
                  extra_content: SEARCH_SIGNATURE,
                  function: { name: "search_restaurants", arguments: "{\"city\":\"Bengaluru\"}" },
                },
              ],
            },
          },
        ],
      },
    ]);
    const second = await readFixture([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  id: "function-call-2",
                  extra_content: MENU_SIGNATURE,
                  function: { name: "get_menu", arguments: "{\"restaurant_id\":\"R001\"}" },
                },
              ],
            },
          },
        ],
      },
    ]);

    const replay = buildChatCompletionsBody({
      model: "gemini-helium",
      tools: [],
      messages: [
        { role: "user", content: "Find a dosa and show the menu" },
        { role: "assistant", content: "", tool_calls: first.result.toolCalls },
        {
          role: "tool",
          name: first.result.toolCalls[0]?.name,
          tool_call_id: first.result.toolCalls[0]?.id,
          content: "{\"ok\":true}",
        },
        { role: "assistant", content: "", tool_calls: second.result.toolCalls },
        {
          role: "tool",
          name: second.result.toolCalls[0]?.name,
          tool_call_id: second.result.toolCalls[0]?.id,
          content: "{\"ok\":true}",
        },
      ],
    });

    const messages = replay.messages as Array<Record<string, unknown>>;
    expect(messages[1]).toMatchObject({
      tool_calls: [{ extra_content: SEARCH_SIGNATURE }],
    });
    expect(messages[3]).toMatchObject({
      tool_calls: [{ extra_content: MENU_SIGNATURE }],
    });
    expect(messages[2]).toMatchObject({ name: "search_restaurants", tool_call_id: "function-call-1" });
    expect(messages[4]).toMatchObject({ name: "get_menu", tool_call_id: "function-call-2" });
  });

  it("appends argument fragments to a single open call when index and id are missing", async () => {
    const { result } = await readFixture([
      {
        choices: [
          {
            delta: {
              tool_calls: [{ id: "function-call-1", function: { name: "get_menu", arguments: "{\"restaurant_id\":" } }],
            },
          },
        ],
      },
      {
        choices: [{ delta: { tool_calls: [{ function: { arguments: "\"R001\"}" } }] } }],
      },
    ]);
    expect(result.toolCalls).toEqual([
      { id: "function-call-1", name: "get_menu", arguments: "{\"restaurant_id\":\"R001\"}" },
    ]);
  });

  it("keeps parallel calls distinct when each fragment has a unique id", async () => {
    const { result } = await readFixture([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  id: "function-call-paris",
                  extra_content: SEARCH_SIGNATURE,
                  function: { name: "search_restaurants", arguments: "{\"city\":\"Bengaluru\"}" },
                },
                {
                  id: "function-call-london",
                  function: { name: "view_cart", arguments: "{}" },
                },
              ],
            },
          },
        ],
      },
    ]);
    expect(result.toolCalls).toHaveLength(2);
    expect(result.toolCalls[0]?.extra_content).toEqual(SEARCH_SIGNATURE);
    expect(result.toolCalls[1]?.extra_content).toBeUndefined();
    expect(result.toolCalls.map((call) => call.id)).toEqual(["function-call-paris", "function-call-london"]);
  });

  it("returns a clear error instead of merging indistinguishable parallel fragments", async () => {
    await expect(
      readFixture([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { function: { name: "search_restaurants", arguments: "{}" } },
                  { function: { name: "view_cart", arguments: "{}" } },
                ],
              },
            },
          ],
        },
      ]),
    ).rejects.toMatchObject({
      code: "LLM_TOOL_CALL_AMBIGUOUS",
    });
  });

  it("returns a clear error when a later fragment cannot be matched to one of several open calls", async () => {
    const assembler = new ToolCallAssembler();
    assembler.apply([
      { id: "call_a", function: { name: "search_restaurants", arguments: "{" } },
      { id: "call_b", function: { name: "view_cart", arguments: "{" } },
    ]);
    expect(() => assembler.apply([{ function: { arguments: "}" } }])).toThrow(AppError);
    try {
      assembler.apply([{ function: { arguments: "}" } }]);
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe("LLM_TOOL_CALL_AMBIGUOUS");
    }
  });

  it("rejects a malformed stream instead of guessing", async () => {
    await expect(
      readOpenAiCompatibleStream(sseStream(["data: {not-json\n"]), () => undefined),
    ).rejects.toMatchObject({
      code: "LLM_PROVIDER_ERROR",
      message: "The model provider returned a malformed stream.",
    });
  });

  it("rejects an incomplete tool call", async () => {
    await expect(
      readFixture([
        {
          choices: [{ delta: { tool_calls: [{ id: "function-call-1", function: { arguments: "{}" } }] } }],
        },
      ]),
    ).rejects.toMatchObject({
      code: "LLM_PROVIDER_ERROR",
      message: "The model provider returned an incomplete tool call.",
    });
  });
});

describe("provider request replay", () => {
  it("sends captured Gemini metadata on the next mocked request", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const streams = [
      sseLines([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    id: "function-call-1",
                    extra_content: SEARCH_SIGNATURE,
                    function: { name: "search_restaurants", arguments: "{\"city\":\"Bengaluru\"}" },
                  },
                ],
              },
            },
          ],
        },
      ]),
      sseLines([{ choices: [{ delta: { content: "I found matching restaurants." } }] }]),
    ];

    const provider = createOpenAiCompatibleProvider({
      name: "gemini",
      baseUrl: PROVIDER_BASE_URLS.gemini ?? "",
      apiKey: "test-key-not-real",
      model: "gemini-helium",
      fetchImpl: async (_url, init) => {
        requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        const body = streams.shift() ?? sseLines([]);
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      },
    });

    const first = await provider.streamTurn({
      messages: [{ role: "user", content: "Find a dosa" }],
      tools: [
        {
          name: "search_restaurants",
          description: "Search restaurants",
          parameters: { type: "object", properties: {} },
        },
      ],
      onToken: () => undefined,
      signal: new AbortController().signal,
    });

    await provider.streamTurn({
      messages: [
        { role: "user", content: "Find a dosa" },
        { role: "assistant", content: first.text, tool_calls: first.toolCalls },
        {
          role: "tool",
          name: first.toolCalls[0]?.name,
          tool_call_id: first.toolCalls[0]?.id,
          content: "{\"ok\":true}",
        },
      ],
      tools: [],
      onToken: () => undefined,
      signal: new AbortController().signal,
    });

    expect(requests).toHaveLength(2);
    const secondMessages = requests[1]?.messages as Array<Record<string, unknown>>;
    expect(secondMessages[1]).toMatchObject({
      role: "assistant",
      tool_calls: [
        {
          id: "function-call-1",
          extra_content: SEARCH_SIGNATURE,
          function: { name: "search_restaurants", arguments: "{\"city\":\"Bengaluru\"}" },
        },
      ],
    });
    expect(secondMessages[2]).toEqual({
      role: "tool",
      name: "search_restaurants",
      tool_call_id: "function-call-1",
      content: "{\"ok\":true}",
    });
    expect(String(requests[0] ? PROVIDER_BASE_URLS.gemini : "")).toContain("generativelanguage.googleapis.com");
  });
});

describe("sanitized provider errors", () => {
  it("redacts keys, bearer tokens, and database URLs", () => {
    const sanitized = sanitizeProviderText(
      "Authorization: Bearer secret-token-value failed for AIzaSyDummyKeyValue1234567890 and postgres://user:pass@host/db",
      ["secret-token-value"],
    );
    expect(sanitized).not.toContain("secret-token-value");
    expect(sanitized).not.toContain("AIzaSyDummyKeyValue1234567890");
    expect(sanitized).not.toContain("postgres://user:pass@host/db");
    expect(sanitized).toContain("[redacted]");
  });

  it("reads a Gemini-style 503 message without keeping secrets", async () => {
    const apiKey = "test-gemini-key-value";
    const provider = createOpenAiCompatibleProvider({
      name: "gemini",
      baseUrl: PROVIDER_BASE_URLS.gemini ?? "",
      apiKey,
      model: "gemini-helium",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 503,
              message: `The model is overloaded. Please retry later. key=${apiKey}`,
              status: "UNAVAILABLE",
            },
          }),
          { status: 503, headers: { "content-type": "application/json" } },
        ),
    });

    await expect(
      provider.streamTurn({
        messages: [{ role: "user", content: "Hello" }],
        tools: [],
        onToken: () => undefined,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({
      code: "LLM_PROVIDER_ERROR",
      details: {
        provider_status: 503,
        provider_status_text: "UNAVAILABLE",
      },
    });

    try {
      await provider.streamTurn({
        messages: [{ role: "user", content: "Hello" }],
        tools: [],
        onToken: () => undefined,
        signal: new AbortController().signal,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      expect(message).toContain("HTTP 503");
      expect(message).toContain("UNAVAILABLE");
      expect(message).toContain("The model is overloaded");
      expect(message).not.toContain(apiKey);
    }

    const parsed = readProviderErrorMessage(
      JSON.stringify({ error: { message: `bad ${apiKey}`, status: "UNAVAILABLE" } }),
      [apiKey],
    );
    expect(parsed.provider_message).not.toContain(apiKey);
  });
});

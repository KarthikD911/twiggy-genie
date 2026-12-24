import { env } from "../config.js";
import { AppError } from "../errors.js";
import {
  buildChatCompletionsBody,
  readOpenAiCompatibleStream,
  type LlmMessage,
  type LlmTool,
  type LlmTurnResult,
  type LlmUsage,
} from "./openai-stream.js";
import { readProviderErrorMessage } from "./provider-error.js";
import { getSharedRequestLimiter, parseRetryAfterMs, type RequestLimiter } from "./rate-limit.js";

export type { LlmMessage, LlmTool, LlmTurnResult, LlmUsage };
export type { LlmToolCall } from "./openai-stream.js";

export type LlmProvider = {
  name: string;
  streamTurn: (input: {
    messages: LlmMessage[];
    tools: LlmTool[];
    onToken: (text: string) => void;
    signal: AbortSignal;
  }) => Promise<LlmTurnResult>;
};

export const PROVIDER_BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
};

export function llmConfigured(): boolean {
  return Boolean(env.llmProvider && env.llmModel && env.llmApiKey);
}

export function resolveLlmBaseUrl(provider = env.llmProvider, baseUrl = env.llmBaseUrl): string {
  if (baseUrl) return baseUrl.replace(/\/$/, "");
  return PROVIDER_BASE_URLS[provider] ?? "";
}

export function llmStatus() {
  return {
    configured: llmConfigured(),
    provider: env.llmProvider || null,
    model: env.llmModel || null,
    base_url_set: Boolean(resolveLlmBaseUrl()),
  };
}

export function createConfiguredLlmProvider(): LlmProvider {
  if (!llmConfigured()) {
    throw new AppError(
      503,
      "LLM_NOT_CONFIGURED",
      "Genie needs LLM_PROVIDER, LLM_MODEL, and LLM_API_KEY on the server. No model call was made.",
    );
  }
  const baseUrl = resolveLlmBaseUrl();
  if (!baseUrl) {
    throw new AppError(
      503,
      "LLM_NOT_CONFIGURED",
      "This LLM provider needs LLM_BASE_URL. No model call was made.",
    );
  }
  return createOpenAiCompatibleProvider({
    name: env.llmProvider,
    baseUrl,
    apiKey: env.llmApiKey,
    model: env.llmModel,
    limiter: getSharedRequestLimiter(env.llmMaxRequestsPerMinute),
    maxRetryAfterMs: env.llmMax429RetryAfterMs,
  });
}

export function createOpenAiCompatibleProvider(input: {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  limiter?: RequestLimiter;
  maxRetryAfterMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): LlmProvider {
  const fetchImpl = input.fetchImpl ?? fetch;
  const sleep = input.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const maxRetryAfterMs = input.maxRetryAfterMs ?? 60_000;

  async function postChat(messages: LlmMessage[], tools: LlmTool[], signal: AbortSignal): Promise<Response> {
    if (input.limiter) await input.limiter.acquire();
    if (signal.aborted) {
      throw new AppError(504, "LLM_PROVIDER_ERROR", "The model provider timed out.");
    }
    try {
      return await fetchImpl(`${input.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${input.apiKey}`,
        },
        body: JSON.stringify(
          buildChatCompletionsBody({
            model: input.model,
            messages,
            tools,
          }),
        ),
        signal,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        throw new AppError(504, "LLM_PROVIDER_ERROR", "The model provider timed out.");
      }
      throw error;
    }
  }

  return {
    name: input.name,
    async streamTurn({ messages, tools, onToken, signal }) {
      if (signal.aborted) {
        throw new AppError(504, "LLM_PROVIDER_ERROR", "The model provider timed out.");
      }

      let response = await postChat(messages, tools, signal);
      if (response.status === 429) {
        const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
        if (retryAfterMs !== null && retryAfterMs <= maxRetryAfterMs) {
          await response.text().catch(() => "");
          await sleep(retryAfterMs);
          response = await postChat(messages, tools, signal);
        }
      }

      if (!response.ok || !response.body) {
        const raw = await response.text().catch(() => "");
        const parsed = readProviderErrorMessage(raw, [input.apiKey, env.databaseUrl, env.authSecret]);
        const statusLabel = parsed.provider_status_text
          ? `HTTP ${response.status} ${parsed.provider_status_text}`
          : `HTTP ${response.status}`;
        throw new AppError(
          502,
          "LLM_PROVIDER_ERROR",
          `The model provider returned ${statusLabel}: ${parsed.provider_message}`,
          {
            provider_status: response.status,
            provider_status_text: parsed.provider_status_text,
            provider_message: parsed.provider_message,
            retry_after_ms: parseRetryAfterMs(response.headers.get("retry-after")),
          },
        );
      }

      return readOpenAiCompatibleStream(response.body, onToken);
    },
  };
}

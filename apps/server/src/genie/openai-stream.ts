import { AppError } from "../errors.js";

export type LlmToolCall = {
  id: string;
  name: string;
  arguments: string;
  extra_content?: unknown;
};

export type LlmTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type LlmMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  tool_call_id?: string;
  tool_calls?: LlmToolCall[];
};

export type LlmUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

export type LlmTurnResult = {
  text: string;
  toolCalls: LlmToolCall[];
  usage?: LlmUsage;
};

type ToolCallDelta = {
  index?: unknown;
  id?: unknown;
  type?: unknown;
  extra_content?: unknown;
  function?: {
    name?: unknown;
    arguments?: unknown;
  };
};

type AssembledToolCall = {
  id: string;
  name: string;
  arguments: string;
  extra_content?: unknown;
  hasExtraContent: boolean;
};

function malformed(message: string): AppError {
  return new AppError(502, "LLM_PROVIDER_ERROR", message);
}

function ambiguous(message: string): AppError {
  return new AppError(502, "LLM_TOOL_CALL_AMBIGUOUS", message);
}

function cloneJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readArguments(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return JSON.stringify(value);
  throw malformed("The model provider returned malformed tool-call arguments.");
}

export function buildChatCompletionsBody(input: {
  model: string;
  messages: LlmMessage[];
  tools: LlmTool[];
}): Record<string, unknown> {
  return {
    model: input.model,
    stream: true,
    messages: input.messages.map((message) => {
      if (message.role === "tool") {
        const toolMessage: Record<string, unknown> = {
          role: "tool",
          tool_call_id: message.tool_call_id,
          content: message.content,
        };
        if (message.name) toolMessage.name = message.name;
        return toolMessage;
      }

      if (message.role === "assistant" && message.tool_calls?.length) {
        return {
          role: "assistant",
          content: message.content,
          tool_calls: message.tool_calls.map((call) => {
            const payload: Record<string, unknown> = {
              id: call.id,
              type: "function",
              function: { name: call.name, arguments: call.arguments },
            };
            if (call.extra_content !== undefined) {
              payload.extra_content = cloneJson(call.extra_content);
            }
            return payload;
          }),
        };
      }

      return {
        role: message.role,
        content: message.content,
      };
    }),
    tools: input.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    })),
  };
}

export class ToolCallAssembler {
  private readonly calls: AssembledToolCall[] = [];
  private readonly byIndex = new Map<number, AssembledToolCall>();
  private readonly byId = new Map<string, AssembledToolCall>();

  apply(deltas: ToolCallDelta[]): void {
    if (deltas.length > 1 && deltas.some((delta) => delta.index === undefined)) {
      const ids = deltas.map((delta) => asNonEmptyString(delta.id));
      if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
        throw ambiguous(
          "The model provider streamed multiple tool calls that could not be distinguished. No tool was run.",
        );
      }
    }

    for (const delta of deltas) {
      this.applyOne(delta);
    }
  }

  finish(): LlmToolCall[] {
    return this.calls.map((call) => {
      if (!call.id || !call.name) {
        throw malformed("The model provider returned an incomplete tool call.");
      }
      const result: LlmToolCall = {
        id: call.id,
        name: call.name,
        arguments: call.arguments,
      };
      if (call.hasExtraContent) {
        result.extra_content = cloneJson(call.extra_content);
      }
      return result;
    });
  }

  private applyOne(delta: ToolCallDelta): void {
    const call = this.resolveCall(delta);
    const id = asNonEmptyString(delta.id);
    if (id) {
      if (call.id && call.id !== id) {
        throw ambiguous("The model provider reused a tool-call slot for a different call. No tool was run.");
      }
      const existing = this.byId.get(id);
      if (existing && existing !== call) {
        throw ambiguous("The model provider streamed two tool calls with the same id. No tool was run.");
      }
      call.id = id;
      this.byId.set(id, call);
    }

    if (typeof delta.function?.name === "string" && delta.function.name) {
      call.name += delta.function.name;
    }
    const argumentChunk = readArguments(delta.function?.arguments);
    if (argumentChunk !== undefined) {
      call.arguments += argumentChunk;
    }
    if ("extra_content" in delta) {
      call.extra_content = cloneJson(delta.extra_content);
      call.hasExtraContent = true;
    }
  }

  private resolveCall(delta: ToolCallDelta): AssembledToolCall {
    if (delta.index !== undefined) {
      if (typeof delta.index !== "number" || !Number.isInteger(delta.index) || delta.index < 0) {
        throw malformed("The model provider returned a malformed tool-call index.");
      }
      const existing = this.byIndex.get(delta.index);
      if (existing) return existing;
      const created = this.createCall();
      this.byIndex.set(delta.index, created);
      return created;
    }

    const id = asNonEmptyString(delta.id);
    if (id) {
      const existing = this.byId.get(id);
      if (existing) return existing;
      return this.createCall();
    }

    if (this.calls.length === 1) {
      const only = this.calls[0];
      if (!only) {
        throw ambiguous("The model provider streamed a tool-call fragment that could not be matched. No tool was run.");
      }
      return only;
    }

    if (this.calls.length === 0) {
      return this.createCall();
    }

    throw ambiguous(
      "The model provider streamed a tool-call fragment without an index or id, and more than one call is open. No tool was run.",
    );
  }

  private createCall(): AssembledToolCall {
    const created: AssembledToolCall = {
      id: "",
      name: "",
      arguments: "",
      hasExtraContent: false,
    };
    this.calls.push(created);
    return created;
  }
}

function readToolCallList(value: unknown): ToolCallDelta[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw malformed("The model provider returned malformed tool calls.");
  }
  return value as ToolCallDelta[];
}

function readToolCallDeltas(payload: unknown): { source: "delta" | "message" | "none"; deltas: ToolCallDelta[] } {
  if (!payload || typeof payload !== "object") return { source: "none", deltas: [] };
  const choice = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choice) || choice.length === 0) return { source: "none", deltas: [] };
  const first = choice[0];
  if (!first || typeof first !== "object") return { source: "none", deltas: [] };
  const delta = (first as { delta?: unknown }).delta;
  const message = (first as { message?: unknown }).message;
  const fromDelta =
    delta && typeof delta === "object" ? readToolCallList((delta as { tool_calls?: unknown }).tool_calls) : undefined;
  if (fromDelta) return { source: "delta", deltas: fromDelta };
  const fromMessage =
    message && typeof message === "object"
      ? readToolCallList((message as { tool_calls?: unknown }).tool_calls)
      : undefined;
  if (fromMessage) return { source: "message", deltas: fromMessage };
  return { source: "none", deltas: [] };
}

function readUsage(payload: unknown): LlmUsage | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const usage = (payload as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") return undefined;
  const row = usage as Record<string, unknown>;
  const prompt = typeof row.prompt_tokens === "number" ? row.prompt_tokens : undefined;
  const completion = typeof row.completion_tokens === "number" ? row.completion_tokens : undefined;
  const total = typeof row.total_tokens === "number" ? row.total_tokens : undefined;
  if (prompt === undefined && completion === undefined && total === undefined) return undefined;
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total };
}

function readTextDelta(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const choice = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choice) || choice.length === 0) return "";
  const first = choice[0];
  if (!first || typeof first !== "object") return "";
  const delta = (first as { delta?: unknown }).delta;
  if (!delta || typeof delta !== "object") return "";
  const content = (delta as { content?: unknown }).content;
  return typeof content === "string" ? content : "";
}

export async function readOpenAiCompatibleStream(
  body: ReadableStream<Uint8Array>,
  onToken: (text: string) => void,
): Promise<LlmTurnResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const assembler = new ToolCallAssembler();
  let buffer = "";
  let text = "";
  let sawDeltaToolCalls = false;
  let usage: LlmUsage | undefined;

  const consumeLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(data) as unknown;
    } catch {
      throw malformed("The model provider returned a malformed stream.");
    }

    if (parsed && typeof parsed === "object" && "error" in parsed) {
      throw malformed("The model provider returned an error in the stream.");
    }

    const token = readTextDelta(parsed);
    if (token) {
      text += token;
      onToken(token);
    }

    usage = readUsage(parsed) ?? usage;

    const toolCalls = readToolCallDeltas(parsed);
    if (toolCalls.source === "delta" && toolCalls.deltas.length > 0) {
      sawDeltaToolCalls = true;
      assembler.apply(toolCalls.deltas);
    } else if (toolCalls.source === "message" && toolCalls.deltas.length > 0 && !sawDeltaToolCalls) {
      assembler.apply(toolCalls.deltas);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) consumeLine(line);
  }

  buffer += decoder.decode();
  if (buffer.trim()) consumeLine(buffer);

  return {
    text,
    toolCalls: assembler.finish(),
    ...(usage ? { usage } : {}),
  };
}

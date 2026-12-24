import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { env } from "../config.js";
import { AppError } from "../errors.js";

export type McpToolInfo = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

export async function withGenieMcpClient<T>(
  bearerToken: string,
  handler: (client: Client) => Promise<T>,
): Promise<T> {
  const mcpUrl = process.env.MCP_BASE_URL?.trim() || env.mcpBaseUrl;
  const client = new Client({ name: "twiggy-genie-agent", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });

  try {
    await client.connect(transport);
  } catch (error) {
    await client.close().catch(() => undefined);
    if (error instanceof AppError) throw error;
    const cause = error instanceof Error ? error.message : "Unknown MCP client error";
    throw new AppError(502, "MCP_CLIENT_ERROR", "Genie could not reach the authenticated MCP server.", {
      cause: cause.slice(0, 180),
    });
  }

  try {
    return await handler(client);
  } finally {
    await client.close().catch(() => undefined);
  }
}

export async function listGenieTools(client: Client): Promise<McpToolInfo[]> {
  const listed = await client.listTools();
  return listed.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema as Record<string, unknown> | undefined,
  }));
}

export async function callGenieTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const started = Date.now();
  const result = await client.callTool({ name, arguments: args });
  const structured = (result.structuredContent ?? {}) as {
    ok?: boolean;
    error?: string;
    message?: string;
    details?: Record<string, unknown>;
    data?: unknown;
  };
  return {
    durationMs: Date.now() - started,
    isError: Boolean(result.isError) || structured.ok === false,
    structured,
  };
}

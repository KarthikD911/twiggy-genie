import type { Request, Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Database } from "@twiggy/database";
import { authenticate } from "../auth/service.js";
import { AppError, toErrorBody } from "../errors.js";
import { readBearerToken, requireDatabase } from "../http.js";
import { createTwiggyMcpServer } from "./server.js";

export async function handleMcpRequest(
  req: Request,
  res: Response,
  db: Database | null,
  secret: string,
) {
  try {
    const database = requireDatabase(db);
    const user = await authenticate(database, secret, readBearerToken(req.header("authorization")));

    if (req.method === "GET" || req.method === "DELETE") {
      res.status(405).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed." },
        id: null,
      });
      return;
    }

    const server = createTwiggyMcpServer(database, secret, user.id);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
  } catch (error) {
    if (error instanceof AppError) {
      res.status(error.status).json(toErrorBody(error));
      return;
    }
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
}

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import cors from "cors";
import express from "express";
import {
  addCartItemSchema,
  budgetConfirmSchema,
  budgetRequestSchema,
  cancelOrderSchema,
  chatBodySchema,
  evalTokenBodySchema,
  loginBodySchema,
  menuQuerySchema,
  placeOrderSchema,
  preferenceMemoryPatchSchema,
  previewOrderSchema,
  profilePatchSchema,
  requestConstraintsPatchSchema,
  replaceCartItemSchema,
  restaurantSearchQuerySchema,
  signupBodySchema,
  smartBasketBodySchema,
  updateCartItemSchema,
} from "@twiggy/contracts";
import { createDatabase, pingDatabase, type Database } from "@twiggy/database";
import { confirmBudgetIncrease, requestBudgetIncrease } from "./auth/budget.js";
import { login, logout, signup, createEvalUser } from "./auth/service.js";
import { getProfile, updateProfile } from "./auth/profile.js";
import { addCartItem, removeCartItem, replaceCartItem, updateCartItem, viewCart } from "./commerce/cart.js";
import { updateRequestConstraints } from "./commerce/cart-constraints.js";
import { getMenu } from "./commerce/menu.js";
import { cancelOrder, getSafetyReceipt, listOrders, placeOrder, previewOrder, trackOrder } from "./commerce/orders.js";
import {
  clearPreferenceMemory,
  getPreferenceMemory,
  setPreferenceMemoryEnabled,
} from "./commerce/preference-memory.js";
import { openOrderEventStream, OrderEventHub, writeOrderSnapshot } from "./commerce/order-events.js";
import { searchRestaurants } from "./commerce/restaurants.js";
import { env } from "./config.js";
import { AppError } from "./errors.js";
import { createAuthMiddleware, errorHandler, requireDatabase, type AuthedRequest } from "./http.js";
import { handleMcpRequest } from "./mcp/http.js";
import { recommendSmartBasket } from "./commerce/smart-basket.js";
import { getOrCreateConversation, listConversationMessages, listUserConversations } from "./genie/conversations.js";
import { llmStatus } from "./genie/llm.js";
import type { LlmProvider } from "./genie/llm.js";
import { runGenieTurn, type GenieEvent } from "./genie/orchestrator.js";
import { loadShowcaseSummary } from "./evaluation/showcase.js";

type AppDatabase = {
  db: Database | null;
  status: "connected" | "not_configured" | "unreachable";
};

async function resolveDatabase(): Promise<AppDatabase> {
  if (!env.databaseUrl) {
    return { db: null, status: "not_configured" };
  }

  try {
    const reachable = await pingDatabase(env.databaseUrl);
    if (!reachable) {
      return { db: null, status: "unreachable" };
    }
    return { db: createDatabase(env.databaseUrl).db, status: "connected" };
  } catch {
    return { db: null, status: "unreachable" };
  }
}

function parseBody<T>(schema: { parse: (value: unknown) => T }, body: unknown): T {
  try {
    return schema.parse(body);
  } catch {
    throw new AppError(400, "INVALID_BODY", "The request body is invalid.");
  }
}

export async function createApp(options?: { llmProvider?: LlmProvider }) {
  const app = express();
  const database = await resolveDatabase();
  const requireAuth = createAuthMiddleware(database.db, env.authSecret);
  const orderEvents = new OrderEventHub(() => database.db);

  app.use(cors({ origin: env.allowedOrigins }));
  app.use(express.json({ limit: "100kb" }));

  const health = (_req: express.Request, res: express.Response) => {
    const connected = database.status === "connected";
    res.status(connected ? 200 : 503).json({
      status: connected ? "ok" : "degraded",
      service: "twiggy-genie-server",
      database: database.status,
      timestamp: new Date().toISOString(),
    });
  };
  app.get("/api/health", health);
  app.get("/health", health);

  app.get("/api/public-config", (_req, res) => {
    res.json({
      app_url: env.appUrl || null,
      public_api_url: env.publicApiUrl,
      mcp_url: env.mcpBaseUrl,
    });
  });

  app.get("/api/evaluation/showcase", (_req, res) => {
    res.json(loadShowcaseSummary());
  });

  app.get("/api/restaurants", async (req, res, next) => {
    try {
      const parsed = restaurantSearchQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new AppError(400, "INVALID_QUERY", parsed.error.issues.map((issue) => issue.message).join("; "));
      }
      const db = requireDatabase(database.db);
      res.json(
        await searchRestaurants(db, {
          ...parsed.data,
          is_open: parsed.data.is_open ?? true,
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/restaurants/:id/menu", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const parsed = menuQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new AppError(400, "INVALID_QUERY", parsed.error.issues.map((issue) => issue.message).join("; "));
      }
      const db = requireDatabase(database.db);
      res.json(await getMenu(db, req.user!.id, String(req.params.id), parsed.data));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/auth/signup", async (req, res, next) => {
    try {
      if (!env.authSecret) {
        throw new AppError(500, "AUTH_NOT_CONFIGURED", "AUTH_SECRET is not set.");
      }
      const body = parseBody(signupBodySchema, req.body);
      const db = requireDatabase(database.db);
      const result = await signup(db, env.authSecret, {
        email: body.email,
        password: body.password,
        displayName: body.display_name,
        city: body.city,
        address: body.address,
        diet: body.diet,
        allergens: body.allergens,
        budget: body.budget,
      });
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const body = parseBody(loginBodySchema, req.body);
      const db = requireDatabase(database.db);
      res.json(await login(db, env.authSecret, body.email, body.password));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/auth/logout", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      if (req.token) {
        await logout(db, env.authSecret, req.token);
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/eval/token", async (req, res, next) => {
    try {
      if (!env.evalEnabled) {
        throw new AppError(404, "EVAL_DISABLED", "The evaluation token endpoint is disabled.");
      }
      if (!env.authSecret) {
        throw new AppError(500, "AUTH_NOT_CONFIGURED", "AUTH_SECRET is not set.");
      }
      const body = parseBody(evalTokenBodySchema, req.body);
      const db = requireDatabase(database.db);
      const result = await createEvalUser(db, env.authSecret, body);
      res.json({ token: result.token });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/profile", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      res.json(await getProfile(db, req.user!.id));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/profile", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(profilePatchSchema, req.body ?? {});
      const db = requireDatabase(database.db);
      res.json(await updateProfile(db, req.user!.id, body));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/profile/budget-requests", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(budgetRequestSchema, req.body);
      const db = requireDatabase(database.db);
      res.status(201).json(await requestBudgetIncrease(db, env.authSecret, req.user!.id, body.budget));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/profile/budget-requests/confirm", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(budgetConfirmSchema, req.body);
      const db = requireDatabase(database.db);
      res.json(await confirmBudgetIncrease(db, env.authSecret, req.user!.id, body.approval_id));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/preferences/memory", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      res.json(await getPreferenceMemory(db, req.user!.id));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/preferences/memory", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(preferenceMemoryPatchSchema, req.body ?? {});
      const db = requireDatabase(database.db);
      res.json(await setPreferenceMemoryEnabled(db, req.user!.id, body.enabled));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/preferences/memory/clear", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      res.json(await clearPreferenceMemory(db, req.user!.id));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/cart", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      res.json(await viewCart(db, req.user!.id));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/cart/request-constraints", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(requestConstraintsPatchSchema, req.body ?? {});
      const db = requireDatabase(database.db);
      await updateRequestConstraints(db, req.user!.id, body);
      res.json(await viewCart(db, req.user!.id));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/cart/items", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(addCartItemSchema, req.body);
      const db = requireDatabase(database.db);
      res.status(201).json(await addCartItem(db, req.user!.id, body.dish_id, body.quantity));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/cart/items/:id", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(updateCartItemSchema, req.body);
      const db = requireDatabase(database.db);
      res.json(await updateCartItem(db, req.user!.id, String(req.params.id), body.quantity));
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/cart/items/:id", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      res.json(await removeCartItem(db, req.user!.id, String(req.params.id)));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/cart/items/:id/replace", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(replaceCartItemSchema, req.body);
      const db = requireDatabase(database.db);
      res.json(await replaceCartItem(db, req.user!.id, String(req.params.id), body.dish_id, body.quantity, body.expected_cart_version));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/orders/safety-receipt", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      res.json(await getSafetyReceipt(db, req.user!.id));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/orders/preview", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      parseBody(previewOrderSchema, req.body ?? {});
      const db = requireDatabase(database.db);
      res.json(await previewOrder(db, env.authSecret, req.user!.id));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/orders", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(placeOrderSchema, req.body ?? {});
      const db = requireDatabase(database.db);
      res.status(201).json(await placeOrder(db, env.authSecret, req.user!.id, body.confirmation_id));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/orders", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      res.json(await listOrders(db, req.user!.id));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/orders/:id", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      res.json(await trackOrder(db, req.user!.id, String(req.params.id)));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/orders/:id/events", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      const orderId = String(req.params.id);
      const order = await trackOrder(db, req.user!.id, orderId);
      openOrderEventStream(res);
      writeOrderSnapshot(res, order);
      const subscriberId = orderEvents.subscribe(req.user!.id, orderId, res, order);
      const cleanup = () => {
        orderEvents.unsubscribe(subscriberId);
      };
      req.on("close", cleanup);
      res.on("close", cleanup);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/orders/:id/cancel", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(cancelOrderSchema, req.body ?? {});
      const db = requireDatabase(database.db);
      const orderId = String(req.params.id);
      const cancelled = await cancelOrder(db, req.user!.id, orderId, body.reason);
      await orderEvents.publishOrder(orderId);
      res.json(cancelled);
    } catch (error) {
      next(error);
    }
  });

  app.all("/mcp", async (req, res) => {
    await handleMcpRequest(req, res, database.db, env.authSecret);
  });

  app.get("/api/genie/status", (_req, res) => {
    res.json({
      llm: llmStatus(),
      mcp: "/mcp",
      streaming: true,
    });
  });

  app.post("/api/smart-basket", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const body = parseBody(smartBasketBodySchema, req.body ?? {});
      const db = requireDatabase(database.db);
      res.json(await recommendSmartBasket(db, req.user!.id, body));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/conversations", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      res.json({ conversations: await listUserConversations(db, req.user!.id) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/conversations/:id", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = requireDatabase(database.db);
      const conversation = await getOrCreateConversation(db, req.user!.id, String(req.params.id));
      const rows = await listConversationMessages(db, conversation.id);
      res.json({
        id: conversation.id,
        status: conversation.status,
        messages: rows.map((row) => ({
          role: row.role,
          content: row.content,
          created_at: row.createdAt.toISOString(),
          recommendations: row.role === "assistant" && row.toolActivity && typeof row.toolActivity === "object"
            && "recommendations" in row.toolActivity && Array.isArray(row.toolActivity.recommendations)
            ? row.toolActivity.recommendations : undefined,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  const activeChatUsers = new Set<string>();
  app.post("/api/chat", requireAuth, async (req: AuthedRequest, res, next) => {
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let lockedUser: string | undefined;
    const stopHeartbeat = () => {
      if (heartbeat) clearInterval(heartbeat);
    };
    res.once("close", stopHeartbeat);
    try {
      const body = parseBody(chatBodySchema, req.body ?? {});
      const db = requireDatabase(database.db);
      if (body.conversation_id) {
        await getOrCreateConversation(db, req.user!.id, body.conversation_id);
      }
      const userId = req.user!.id;
      if (activeChatUsers.has(userId)) throw new AppError(409, "CHAT_IN_PROGRESS", "Genie is still working on your previous request. Wait or reopen the conversation before sending another message.");
      activeChatUsers.add(userId);
      lockedUser = userId;
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();

      // Keep the stream alive during model/tool waits and proxy idle periods.
      heartbeat = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) res.write(": heartbeat\n\n");
      }, 15_000);

      const emit = (event: GenieEvent) => {
        if (res.destroyed || res.writableEnded) return;
        res.write(`event: ${event.type}\n`);
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      await runGenieTurn({
        db,
        userId: req.user!.id,
        bearerToken: req.token ?? "",
        conversationId: body.conversation_id,
        message: body.message,
        approve: body.approve,
        provider: options?.llmProvider,
        emit,
      });
      res.end();
    } catch (error) {
      if (res.destroyed || res.writableEnded) return;
      if (!res.headersSent) {
        next(error);
        return;
      }
      const message = error instanceof Error ? error.message : "Chat failed.";
      res.write(`event: error\n`);
      res.write(`data: ${JSON.stringify({ type: "error", error: "CHAT_FAILED", message })}\n\n`);
      res.end();
    } finally {
      stopHeartbeat();
      if (lockedUser) activeChatUsers.delete(lockedUser);
    }
  });

  if (env.serveWeb && existsSync(env.webDist)) {
    app.use(express.static(env.webDist));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api") || req.path.startsWith("/mcp")) {
        next();
        return;
      }
      res.sendFile(resolve(env.webDist, "index.html"));
    });
  }

  app.use(errorHandler);
  return app;
}

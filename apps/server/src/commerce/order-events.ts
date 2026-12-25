import type { Response } from "express";
import type { Database } from "@twiggy/database";
import { trackOrder } from "./orders.js";

type OrderView = Awaited<ReturnType<typeof trackOrder>>;

type Subscriber = {
  id: string;
  userId: string;
  orderId: string;
  res: Response;
  lastStatus: string;
  lastHistoryLength: number;
};

function writeEvent(res: Response, event: string, data: unknown, id?: string) {
  if (id) {
    res.write(`id: ${id}\n`);
  }
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export class OrderEventHub {
  private readonly subscribers = new Map<string, Subscriber>();
  private timer: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private ticking = false;
  private nextId = 1;

  constructor(private readonly getDatabase: () => Database | null) {}

  subscriberCount(): number {
    return this.subscribers.size;
  }

  subscribe(userId: string, orderId: string, res: Response, current: OrderView): string {
    const id = `sub_${this.nextId}`;
    this.nextId += 1;
    this.subscribers.set(id, {
      id,
      userId,
      orderId,
      res,
      lastStatus: current.status,
      lastHistoryLength: current.history.length,
    });
    this.ensureTimers();
    return id;
  }

  unsubscribe(id: string) {
    this.subscribers.delete(id);
    if (this.subscribers.size === 0) {
      this.stopTimers();
    }
  }

  async publishOrder(orderId: string) {
    const database = this.getDatabase();
    if (!database) return;
    const targets = [...this.subscribers.values()].filter((subscriber) => subscriber.orderId === orderId);
    for (const subscriber of targets) {
      await this.refreshSubscriber(database, subscriber, true);
    }
  }

  stop() {
    this.stopTimers();
    for (const subscriber of this.subscribers.values()) {
      if (!subscriber.res.writableEnded) {
        subscriber.res.end();
      }
    }
    this.subscribers.clear();
  }

  private ensureTimers() {
    if (!this.timer) {
      this.timer = setInterval(() => {
        void this.tick();
      }, 1000);
    }
    if (!this.heartbeat) {
      this.heartbeat = setInterval(() => {
        for (const subscriber of this.subscribers.values()) {
          if (!subscriber.res.writableEnded) {
            subscriber.res.write(`: heartbeat\n\n`);
          }
        }
      }, 15000);
    }
  }

  private stopTimers() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  private async tick() {
    if (this.ticking) return;
    const database = this.getDatabase();
    if (!database) return;
    this.ticking = true;
    try {
      const seen = new Set<string>();
      for (const subscriber of [...this.subscribers.values()]) {
        const key = `${subscriber.userId}:${subscriber.orderId}`;
        if (seen.has(key)) {
          await this.refreshSubscriber(database, subscriber, false);
          continue;
        }
        seen.add(key);
        await this.refreshSubscriber(database, subscriber, false);
      }
    } finally {
      this.ticking = false;
    }
  }

  private async refreshSubscriber(database: Database, subscriber: Subscriber, force: boolean) {
    if (subscriber.res.writableEnded) {
      this.unsubscribe(subscriber.id);
      return;
    }
    try {
      const order = await trackOrder(database, subscriber.userId, subscriber.orderId);
      const changed =
        force || order.status !== subscriber.lastStatus || order.history.length !== subscriber.lastHistoryLength;
      if (!changed) return;
      subscriber.lastStatus = order.status;
      subscriber.lastHistoryLength = order.history.length;
      writeEvent(
        subscriber.res,
        "status",
        {
          type: "status",
          simulated: true,
          order,
        },
        `${order.order_id}:${order.status}:${order.history.length}`,
      );
    } catch {
      writeEvent(subscriber.res, "error", {
        type: "error",
        error: "ORDER_STREAM_FAILED",
        message: "The simulated order stream could not refresh this order.",
      });
      subscriber.res.end();
      this.unsubscribe(subscriber.id);
    }
  }
}

export function openOrderEventStream(res: Response) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
}

export function writeOrderSnapshot(res: Response, order: OrderView) {
  writeEvent(
    res,
    "snapshot",
    {
      type: "snapshot",
      simulated: true,
      order,
    },
    `${order.order_id}:${order.status}:${order.history.length}`,
  );
}

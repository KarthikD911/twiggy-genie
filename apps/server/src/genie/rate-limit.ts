export type RateLimitClock = {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

const defaultClock: RateLimitClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export class RequestLimiter {
  private readonly timestamps: number[] = [];
  private chain: Promise<void> = Promise.resolve();

  constructor(
    readonly maxPerMinute: number,
    private readonly clock: RateLimitClock = defaultClock,
  ) {}

  acquire(): Promise<void> {
    const run = this.chain.then(() => this.waitForSlot());
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async waitForSlot(): Promise<void> {
    if (this.maxPerMinute <= 0) return;
    while (true) {
      const now = this.clock.now();
      while (this.timestamps.length > 0 && now - this.timestamps[0]! >= 60_000) {
        this.timestamps.shift();
      }
      if (this.timestamps.length < this.maxPerMinute) {
        this.timestamps.push(now);
        return;
      }
      const waitMs = Math.max(1, 60_000 - (now - this.timestamps[0]!) + 1);
      await this.clock.sleep(waitMs);
    }
  }
}

export function parseRetryAfterMs(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.ceil(seconds * 1000);
  }
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - now);
}

let sharedLimiter: RequestLimiter | null = null;
let sharedLimit = -1;

export function getSharedRequestLimiter(maxPerMinute: number): RequestLimiter {
  if (!sharedLimiter || sharedLimit !== maxPerMinute) {
    sharedLimiter = new RequestLimiter(maxPerMinute);
    sharedLimit = maxPerMinute;
  }
  return sharedLimiter;
}

export function pacedChatTimeoutMs(baseTimeoutMs: number, maxToolCalls: number, maxPerMinute: number): number {
  if (maxPerMinute <= 0) return baseTimeoutMs;
  return baseTimeoutMs + maxToolCalls * 60_000;
}

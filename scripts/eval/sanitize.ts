const SECRET_KEYS = new Set([
  "token",
  "authorization",
  "confirmation_id",
  "password",
  "api_key",
  "llm_api_key",
]);

export function sanitizeTrace(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
      .replace(/\b(?:sk|AIza)[A-Za-z0-9_-]{8,}\b/g, "[redacted]");
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeTrace(item));
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(([key, nested]) => {
      const lower = key.toLowerCase();
      if (SECRET_KEYS.has(lower) || lower.includes("token") || lower.includes("secret")) {
        return [key, "[redacted]"];
      }
      if (lower === "address" || lower === "address_text" || lower === "email") {
        return [key, "[omitted]"];
      }
      return [key, sanitizeTrace(nested)];
    });
    return Object.fromEntries(entries);
  }
  return value;
}

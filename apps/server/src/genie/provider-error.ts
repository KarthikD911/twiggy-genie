const SECRET_PATTERNS = [
  /authorization\s*[:=]\s*bearer\s+\S+/gi,
  /bearer\s+[a-z0-9._\-+=/]+/gi,
  /postgres(?:ql)?:\/\/\S+/gi,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /AQ\.[A-Za-z0-9._-]{10,}/g,
  /\bsk-[A-Za-z0-9]{10,}\b/g,
];

export function sanitizeProviderText(value: string, secrets: string[] = []): string {
  let sanitized = value;
  for (const secret of secrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 8) {
      sanitized = sanitized.split(trimmed).join("[redacted]");
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, "[redacted]");
  }
  return sanitized.replace(/\s+/g, " ").trim().slice(0, 1200);
}

export function readProviderErrorMessage(raw: string, secrets: string[] = []): {
  provider_status_text: string | null;
  provider_message: string;
} {
  const fallback = sanitizeProviderText(raw, secrets) || "The model provider returned an error with no message.";
  try {
    const parsed = JSON.parse(raw) as unknown;
    const error = extractErrorObject(parsed);
    const message = typeof error?.message === "string" ? error.message : "";
    const statusText =
      typeof error?.status === "string"
        ? error.status
        : typeof error?.code === "string"
          ? error.code
          : null;
    return {
      provider_status_text: statusText,
      provider_message: sanitizeProviderText(message, secrets) || fallback,
    };
  } catch {
    return {
      provider_status_text: null,
      provider_message: fallback,
    };
  }
}

function extractErrorObject(parsed: unknown): { message?: unknown; status?: unknown; code?: unknown } | null {
  if (!parsed || typeof parsed !== "object") return null;
  if (Array.isArray(parsed)) {
    return extractErrorObject(parsed[0]);
  }
  const record = parsed as { error?: unknown; message?: unknown; status?: unknown; code?: unknown };
  if (record.error && typeof record.error === "object") {
    return record.error as { message?: unknown; status?: unknown; code?: unknown };
  }
  return record;
}

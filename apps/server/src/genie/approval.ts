const MODIFICATION_PATTERNS = [
  /\bbut\b/i,
  /\bmake it\b/i,
  /\bchange\b/i,
  /\bremove\b/i,
  /\badd\b/i,
  /\binstead\b/i,
  /\bafter\b/i,
  /\bif\b/i,
  /\bless\b/i,
  /\bmore\b/i,
  /\bcheaper\b/i,
  /\bwait\b/i,
  /\bmaybe\b/i,
  /\bnot yet\b/i,
  /\baddress\b/i,
];

const NEGATIVE_PATTERNS = [
  /^\s*no\b/i,
  /\bdo not\b/i,
  /\bdon't\b/i,
  /\bcancel\b/i,
  /\bstop\b/i,
  /\bnahi\b/i,
];

const APPROVAL_PATTERNS = [
  /^\s*yes\b/i,
  /^\s*haan\b/i,
  /^\s*ha\b/i,
  /\bplace the order\b/i,
  /\bconfirm( the)? order\b/i,
  /\bgo ahead\b/i,
  /\border kar do\b/i,
  /\bconfirm\b/i,
  /\bapprove\b/i,
];

export type ApprovalDecision =
  | { kind: "approve" }
  | { kind: "reject" }
  | { kind: "modify" }
  | { kind: "unclear" };

export function classifyApproval(message: string, explicitUiApprove = false): ApprovalDecision {
  const text = message.trim();
  if (explicitUiApprove && !hasModification(text) && !isNegative(text)) {
    return { kind: "approve" };
  }
  if (!text) {
    return { kind: "unclear" };
  }
  if (hasModification(text)) {
    return { kind: "modify" };
  }
  if (isNegative(text)) {
    return { kind: "reject" };
  }
  if (APPROVAL_PATTERNS.some((pattern) => pattern.test(text))) {
    return { kind: "approve" };
  }
  return { kind: "unclear" };
}

function hasModification(text: string): boolean {
  return MODIFICATION_PATTERNS.some((pattern) => pattern.test(text));
}

function isNegative(text: string): boolean {
  return NEGATIVE_PATTERNS.some((pattern) => pattern.test(text));
}

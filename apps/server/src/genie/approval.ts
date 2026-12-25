import { hasApprovalLanguage, hasModificationLanguage, hasNegativeLanguage, normalizeUserText } from "./language.js";

export type ApprovalDecision =
  | { kind: "approve" }
  | { kind: "reject" }
  | { kind: "modify" }
  | { kind: "unclear" };

export function classifyApproval(message: string, explicitUiApprove = false): ApprovalDecision {
  const text = normalizeUserText(message);
  if (explicitUiApprove && !hasModificationLanguage(text) && !hasNegativeLanguage(text)) {
    return { kind: "approve" };
  }
  if (!text) {
    return { kind: "unclear" };
  }
  if (hasNegativeLanguage(text)) {
    return { kind: "reject" };
  }
  if (hasModificationLanguage(text)) {
    return { kind: "modify" };
  }
  if (hasApprovalLanguage(text)) {
    return { kind: "approve" };
  }
  return { kind: "unclear" };
}

export type ConversationStatus =
  | "UNDERSTANDING"
  | "NEEDS_CLARIFICATION"
  | "SEARCHING"
  | "RECOMMENDING"
  | "CART_READY"
  | "AWAITING_CONFIRMATION"
  | "AWAITING_HIGH_VALUE_CONFIRMATION"
  | "PLACING_ORDER"
  | "ORDER_PLACED"
  | "TRACKING"
  | "CANCELLED";

export type ConversationConstraints = {
  query?: string;
  cuisine?: string;
  mealKind?: "main";
  comfort?: boolean;
  maxBudgetRupees?: number;
  maxEtaMinutes?: number;
  spicePreference?: number;
  minSpiceLevel?: number;
  quantity?: number;
  excludeAllergens?: string[];
  preferFast?: boolean;
  preferCheap?: boolean;
  dietHint?: "veg" | "jain" | "eggetarian";
};

export type PendingPreview = {
  confirmationId: string;
  cartVersion: number;
  total: number;
  expiresAt: string;
  stage: "standard" | "high_value";
  requiresAdditionalConfirmation: boolean;
  preview: Record<string, unknown>;
};

export type ConversationState = {
  constraints: ConversationConstraints;
  cartVersion?: number;
  lastCartItemId?: string;
  lastOrderId?: string;
  pendingPreview?: PendingPreview;
  previewApproved: boolean;
  highValueApproved: boolean;
  requiresFreshPreview?: boolean;
  shownRecommendationIds?: string[];
  restaurantScopedSearch?: boolean;
};

export function emptyConversationState(): ConversationState {
  return {
    constraints: {},
    previewApproved: false,
    highValueApproved: false,
    requiresFreshPreview: false,
  };
}

export function invalidateApprovals(state: ConversationState): ConversationState {
  return {
    ...state,
    pendingPreview: undefined,
    previewApproved: false,
    highValueApproved: false,
  };
}

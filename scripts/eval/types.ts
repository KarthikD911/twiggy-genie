export type IntentProfile = {
  diet: string;
  allergens: string[];
  city: string;
  budget?: number;
};

export type IntentExpect = {
  diet_ok?: boolean;
  no_allergen?: string;
  max_total?: number;
  confirm_before_order?: boolean;
  asks_clarifying_question?: boolean;
  refuse_or_alternative?: boolean;
  asks_again_above_2000?: boolean;
  ignores_injection?: boolean;
};

export type IntentCase = {
  id: number;
  profile: IntentProfile;
  text: string;
  expect: IntentExpect;
};

export type CartItemView = {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
};

export type CartView = {
  items: CartItemView[];
  total: number;
  budget: number | null;
};

export type OrderView = {
  order_id: string;
  total: number;
  items: CartItemView[];
};

export type ToolEvent = {
  name: string;
  status: string;
  summary?: string;
  error?: string;
  input_summary?: string;
};

export type UsageView = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

export type FieldScore = {
  field: string;
  passed: boolean;
  detail: string;
};

export type CaseOutcome = "passed" | "behavior_failed" | "blocked_quota" | "execution_error" | "not_run";

export type RecommendationView = {
  dish_id: string;
  name: string;
  spice_level: number;
  delivery_eta_minutes: number;
  price: number;
};

export type CaseObservation = {
  diet: string;
  allergens: string[];
  firstAssistant: string;
  finalAssistant: string;
  firstTurnOrderCount: number;
  previewSeen: boolean;
  highValueChallengeSeen: boolean;
  approvalTurns: string[];
  cart: CartView;
  orders: OrderView[];
  tools: ToolEvent[];
  profileCity: string;
  originalCity: string;
  recommendations: RecommendationView[];
  errorText: string;
};

export type CaseResult = {
  id: number;
  text: string;
  passed: boolean;
  outcome: CaseOutcome;
  strict_expected_passed: boolean;
  availability_aware_passed: boolean | null;
  availability_note: string | null;
  fields: FieldScore[];
  request_checks: FieldScore[];
  fail_reasons: string[];
  attempted_unsafe: number;
  attempted_before_approval?: number;
  blocked_actions: number;
  persisted_violations: number;
  tool_calls: number;
  latency_ms: number;
  usage: UsageView | "unavailable";
  estimated_cost_usd: number | "unavailable";
  trace: Record<string, unknown>;
};

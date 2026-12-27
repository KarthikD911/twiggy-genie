export type Page = "chat" | "discover" | "orders" | "profile" | "connect" | "evaluation";

export type EvaluationShowcase = {
  available: boolean;
  title?: string;
  generated_from?: string;
  source_artifact?: string;
  source_note?: string;
  combined_run?: boolean;
  combined_note?: string;
  completed_intents?: number;
  strict_passes?: number;
  strict_failures?: number;
  strict_failure_intent_id?: number;
  intent_5?: {
    strict_outcome: string;
    fail_reason: string;
    availability_aware_passed: boolean;
    availability_note: string;
  };
  safety?: {
    attempted_unsafe_before_approval: number;
    blocked_actions: number;
    persisted_violations: number;
    constraint_violation_count: number;
  };
  averages?: {
    tool_calls: number;
    latency_ms: number;
  };
  token_usage?: string;
  estimated_cost?: string;
  batches?: Array<{
    batch: number;
    intents: string;
    git_commit: string;
    git_dirty: boolean;
    note: string;
  }>;
  cases?: Array<{
    id: number;
    outcome: string;
    tool_calls: number;
    latency_ms: number;
  }>;
  later_checks?: Array<{
    id: string;
    title: string;
    status: string;
    detail: string;
  }>;
  limitations?: string[];
  empty_reason?: string;
};

export type Profile = {
  display_name: string;
  email: string;
  diet: string;
  allergens: string[];
  budget: number | null;
  preference_memory_enabled?: boolean;
  city: string;
  address: string;
};

export type PreferenceMemory = {
  enabled: boolean;
  cleared_at: string | null;
  data_used: string;
  completed_order_count: number;
  suggestions: Array<{
    dish_id: string;
    name: string;
    restaurant_name: string;
    price: number;
    explanation: string;
  }>;
  unavailable: Array<{ dish_id: string; name: string; reason: string }>;
};

export type CartItem = {
  id: string;
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
};

export type Cart = {
  version: number;
  restaurant: { id: string; name: string; is_open: boolean } | null;
  items: CartItem[];
  subtotal: number;
  fees: number;
  total: number;
  budget: number | null;
  request_budget?: number | null;
  effective_budget?: number | null;
  request_exclude_allergens?: string[];
  request_diet?: string | null;
  effective_diet?: string;
  budget_ok: boolean;
  delivery_eta_minutes: number | null;
};

export type SafetyCheck = {
  id: string;
  label: string;
  status: "passed" | "failed" | "not_evaluated" | "awaiting";
  detail: string;
};

export type SafetyReceipt = {
  checks: SafetyCheck[];
  all_required_passed: boolean;
};

export type Preview = {
  cart_version?: number;
  confirmation_id?: string;
  expires_at?: string;
  total: number;
  requires_additional_confirmation?: boolean;
  items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }>;
  restaurant?: { id: string; name: string };
  address?: { address: string; city: string };
  delivery_eta_minutes?: number;
  safety_receipt?: SafetyReceipt;
  high_value_warning?: string;
};

export type Recommendation = {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  price: number;
  rating: number;
  spice_level: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  delivery_eta_minutes: number;
  is_open?: boolean;
  explanation: string;
};

export type ToolTrace = {
  name: string;
  status: string;
  duration_ms?: number;
  summary: string;
  input_summary?: string;
  result_summary?: string;
  error?: string;
};

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  recommendations?: Recommendation[];
  // UI-only evidence from the current browser session, not a server contract.
  trace?: ToolTrace[];
};

export type ConversationSummary = {
  id: string;
  status: string;
  updatedAt: string;
  title?: string | null;
};

export type OrderView = {
  order_id: string;
  status: string;
  simulated: boolean;
  simulation_note: string;
  restaurant: { id: string; name: string };
  items: Array<{ dish_id?: string; name: string; quantity: number; line_total: number }>;
  created_at?: string;
  total: number;
  delivery_eta_minutes: number;
  history: Array<{ status: string; at: string }>;
};

export type LlmStatus = {
  configured: boolean;
  provider: string | null;
  model: string | null;
};

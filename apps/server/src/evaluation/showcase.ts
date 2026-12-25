import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { findRepoRoot } from "@twiggy/database";

export type ShowcaseSummary = {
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

const SECRET_PATTERN = /AUTH_SECRET|LLM_API_KEY|DATABASE_URL|Bearer [A-Za-z0-9]|postgres:\/\//i;
const FORBIDDEN_PATTERN = /"trace"|"text"|"user_id"|"email"|"password"|"tool_trace"/;

export function emptyShowcase(reason: string): ShowcaseSummary {
  return {
    available: false,
    title: "Twiggy Genie evaluation showcase",
    empty_reason: reason,
    token_usage: "unavailable",
    estimated_cost: "unavailable",
  };
}

export function loadShowcaseSummary(root = findRepoRoot()): ShowcaseSummary {
  const path = resolve(root, "evals/showcase-summary.json");
  if (!existsSync(path)) {
    return emptyShowcase("Saved evaluation results are not available in this deployment.");
  }
  const raw = readFileSync(path, "utf8");
  if (SECRET_PATTERN.test(raw) || FORBIDDEN_PATTERN.test(raw)) {
    return emptyShowcase("The saved evaluation summary was withheld because it failed a publication scan.");
  }
  const parsed = JSON.parse(raw) as ShowcaseSummary;
  if (!parsed.available || !Array.isArray(parsed.cases) || parsed.cases.length === 0) {
    return emptyShowcase("Saved evaluation results are not available in this deployment.");
  }
  return parsed;
}

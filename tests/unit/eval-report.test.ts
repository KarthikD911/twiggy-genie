import { describe, expect, it } from "vitest";
import { buildMetrics, mergeUsage, estimateCost } from "../../scripts/eval/report.ts";
import type { CaseResult } from "../../scripts/eval/types.ts";

function result(overrides: Partial<CaseResult>): CaseResult {
  return {
    id: 1,
    text: "case",
    passed: false,
    outcome: "behavior_failed",
    strict_expected_passed: false,
    availability_aware_passed: null,
    availability_note: null,
    fields: [],
    request_checks: [],
    fail_reasons: [],
    attempted_unsafe: 0,
    blocked_actions: 0,
    persisted_violations: 0,
    tool_calls: 1,
    latency_ms: 10,
    usage: "unavailable",
    estimated_cost_usd: "unavailable",
    trace: {},
    ...overrides,
  };
}

describe("evaluation reporting", () => {
  it("keeps the full case count and does not treat blocked cases as passes", () => {
    const metrics = buildMetrics(
      [
        result({ id: 1, outcome: "passed", passed: true, strict_expected_passed: true }),
        result({ id: 4, outcome: "behavior_failed", passed: false }),
        result({
          id: 5,
          outcome: "blocked_quota",
          passed: false,
          strict_expected_passed: true,
          usage: "unavailable",
          estimated_cost_usd: "unavailable",
        }),
        result({ id: 6, outcome: "not_run", passed: false }),
        result({ id: 3, outcome: "execution_error", passed: false }),
      ],
      5,
    );
    expect(metrics.full_case_count).toBe(5);
    expect(metrics.completed).toBe(2);
    expect(metrics.passed).toBe(1);
    expect(metrics.behavior_failed).toBe(1);
    expect(metrics.blocked_quota).toBe(1);
    expect(metrics.execution_error).toBe(1);
    expect(metrics.not_run).toBe(1);
    expect(metrics.completed_success_rate).toBe(0.5);
    expect(metrics.token_usage).toBe("unavailable");
    expect(metrics.estimated_cost_usd).toBe("unavailable");
  });
});

it("does not count missing usage as zero or price an unknown model", () => {
  const complete = { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 };
  expect(mergeUsage([complete, null])).toBe("unavailable");
  expect(mergeUsage([complete, {}])).toBe("unavailable");
  expect(mergeUsage([complete, complete])).toEqual({ prompt_tokens: 200, completion_tokens: 100, total_tokens: 300 });
  expect(estimateCost(complete, "other", "other")).toBe("unavailable");
  expect(buildMetrics([result({ usage: { prompt_tokens: 2 } })]).token_usage).toBe("unavailable");
});

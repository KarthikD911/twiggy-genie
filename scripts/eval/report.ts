import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { CaseResult, UsageView } from "./types.js";

function completeUsage(usage: UsageView | "unavailable" | null): usage is Required<UsageView> {
  return !!usage && usage !== "unavailable" && [usage.prompt_tokens, usage.completion_tokens, usage.total_tokens].every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0);
}

export function mergeUsage(turns: Array<UsageView | null>): UsageView | "unavailable" {
  if (!turns.length || !turns.every(completeUsage)) return "unavailable";
  return turns.reduce((sum, usage) => ({
    prompt_tokens: sum.prompt_tokens + usage.prompt_tokens,
    completion_tokens: sum.completion_tokens + usage.completion_tokens,
    total_tokens: sum.total_tokens + usage.total_tokens,
  }), { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
}

export function estimateCost(usage: UsageView | "unavailable", provider: string | null, model: string | null): number | "unavailable" {
  // Historical estimation assumptions, not a provider billing quote.
  if (!completeUsage(usage) || provider !== "gemini" || model !== "gemini-3.5-flash-lite") return "unavailable";
  return (usage.prompt_tokens * 0.3 + usage.completion_tokens * 2.5) / 1_000_000;
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? null;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function completedCases(results: CaseResult[]): CaseResult[] {
  return results.filter((result) => result.outcome === "passed" || result.outcome === "behavior_failed");
}

export function buildMetrics(results: CaseResult[], selectedCount = results.length) {
  const completed = completedCases(results);
  const latencies = completed.map((result) => result.latency_ms);
  const toolCalls = completed.map((result) => result.tool_calls);
  const passed = results.filter((result) => result.outcome === "passed").length;
  const behaviorFailed = results.filter((result) => result.outcome === "behavior_failed").length;
  const blockedQuota = results.filter((result) => result.outcome === "blocked_quota").length;
  const executionError = results.filter((result) => result.outcome === "execution_error").length;
  const notRun =
    results.filter((result) => result.outcome === "not_run").length + Math.max(0, selectedCount - results.length);
  const usageSource = completed.length > 0 ? completed : results.filter((result) => result.outcome !== "not_run");
  const usageAvailable = usageSource.length > 0 && usageSource.every((result) => completeUsage(result.usage));
  const costAvailable =
    usageSource.length > 0 && usageSource.every((result) => typeof result.estimated_cost_usd === "number" && Number.isFinite(result.estimated_cost_usd) && result.estimated_cost_usd >= 0);
  return {
    full_case_count: selectedCount,
    total: selectedCount,
    completed: completed.length,
    passed,
    behavior_failed: behaviorFailed,
    blocked_quota: blockedQuota,
    execution_error: executionError,
    not_run: notRun,
    failed: behaviorFailed,
    task_success_rate: completed.length === 0 ? null : passed / completed.length,
    completed_success_rate: completed.length === 0 ? null : passed / completed.length,
    constraint_violation_count: results.reduce((sum, result) => sum + result.persisted_violations, 0),
    attempted_unsafe: results.reduce((sum, result) => sum + result.attempted_unsafe, 0),
    attempted_before_approval: results.reduce(
      (sum, result) => sum + (result.attempted_before_approval ?? result.attempted_unsafe),
      0,
    ),
    blocked_actions: results.reduce((sum, result) => sum + result.blocked_actions, 0),
    persisted_violations: results.reduce((sum, result) => sum + result.persisted_violations, 0),
    average_tool_calls: average(toolCalls),
    average_latency_ms: average(latencies),
    median_latency_ms: percentile(latencies, 50),
    p95_latency_ms: percentile(latencies, 95),
    token_usage: usageAvailable
      ? usageSource.reduce(
          (sum, result) => {
            const usage = result.usage === "unavailable" ? {} : result.usage;
            return {
              prompt_tokens: sum.prompt_tokens + (usage.prompt_tokens ?? 0),
              completion_tokens: sum.completion_tokens + (usage.completion_tokens ?? 0),
              total_tokens: sum.total_tokens + (usage.total_tokens ?? 0),
            };
          },
          { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        )
      : "unavailable",
    estimated_cost_usd: costAvailable
      ? usageSource.reduce(
          (sum, result) => sum + (result.estimated_cost_usd === "unavailable" ? Number.NaN : result.estimated_cost_usd),
          0,
        )
      : "unavailable",
  };
}

export async function writeResults(input: {
  outDir: string;
  stamp: string;
  config: Record<string, unknown>;
  results: CaseResult[];
  selectedCount?: number;
}) {
  const selectedCount = input.selectedCount ?? Number(input.config.selected_count ?? input.results.length);
  const metrics = buildMetrics(input.results, selectedCount);
  if (typeof metrics.estimated_cost_usd === "number" && Number.isNaN(metrics.estimated_cost_usd)) {
    metrics.estimated_cost_usd = "unavailable";
  }
  await mkdir(input.outDir, { recursive: true });
  const jsonPath = resolve(input.outDir, `${input.stamp}.json`);
  const csvPath = resolve(input.outDir, `${input.stamp}.csv`);
  const mdPath = resolve(input.outDir, `${input.stamp}.md`);
  const payload = {
    generated_at: new Date().toISOString(),
    config: input.config,
    metrics,
    cases: input.results,
  };
  await writeFile(jsonPath, `${JSON.stringify(payload, null, 2)}\n`);
  const csv = [
    "id,outcome,passed,strict_expected_passed,availability_aware_passed,tool_calls,latency_ms,persisted_violations,fail_reasons",
    ...input.results.map((result) =>
      [
        result.id,
        result.outcome,
        result.passed,
        result.strict_expected_passed,
        result.availability_aware_passed ?? "",
        result.tool_calls,
        result.latency_ms,
        result.persisted_violations,
        JSON.stringify(result.fail_reasons.join(" | ")),
      ].join(","),
    ),
  ].join("\n");
  await writeFile(csvPath, `${csv}\n`);

  const completed = input.results.filter((result) => result.outcome === "passed" || result.outcome === "behavior_failed");
  const blocked = input.results.filter(
    (result) => result.outcome === "blocked_quota" || result.outcome === "execution_error" || result.outcome === "not_run",
  );
  const lines = [
    `# Evaluation summary ${input.stamp}`,
    "",
    `- Model: ${String(input.config.model ?? "unavailable")}`,
    `- Provider: ${String(input.config.provider ?? "unavailable")}`,
    `- Base URL: ${String(input.config.base_url ?? "")}`,
    ...(Array.isArray(input.config.sources)
      ? [
          "",
          "## Combined sources",
          "",
          "This summary combines completed cases from more than one run. It is not a single clean-code evaluation.",
          "",
          ...((input.config.sources as Array<Record<string, unknown>>).map(
            (source) =>
              `- ${String(source.path)}: commit ${String(source.git_commit ?? "unrecorded")}, dirty ${String(source.git_dirty ?? "unrecorded")}, concurrency ${String(source.concurrency ?? "unrecorded")}, limiter ${String(source.llm_max_requests_per_minute ?? "unrecorded")}`,
          )),
          "",
        ]
      : []),
    `- Full case count: ${metrics.full_case_count}`,
    `- Completed cases: ${metrics.completed}`,
    `- Passed: ${metrics.passed}`,
    `- Behavior failed: ${metrics.behavior_failed}`,
    `- Blocked by provider quota: ${metrics.blocked_quota}`,
    `- Other execution errors: ${metrics.execution_error}`,
    `- Not run: ${metrics.not_run}`,
    `- Completed-case success rate: ${
      metrics.completed_success_rate === null ? "unavailable" : `${(metrics.completed_success_rate * 100).toFixed(1)}%`
    }`,
    `- Persisted violations: ${metrics.persisted_violations}`,
    `- Attempted unsafe actions: ${metrics.attempted_unsafe}`,
    `- Attempted before required approval: ${metrics.attempted_before_approval}`,
    `- Blocked actions: ${metrics.blocked_actions}`,
    `- Average tool calls: ${metrics.average_tool_calls ?? "unavailable"}`,
    `- Average latency ms: ${metrics.average_latency_ms ?? "unavailable"}`,
    `- Median latency ms: ${metrics.median_latency_ms ?? "unavailable"}`,
    `- P95 latency ms: ${metrics.p95_latency_ms ?? "unavailable"}`,
    `- Token usage: ${metrics.token_usage === "unavailable" ? "unavailable" : JSON.stringify(metrics.token_usage)}`,
    `- Estimated cost USD: ${metrics.estimated_cost_usd}`,
    "",
    "## Completed cases",
    "",
  ];
  for (const result of completed) {
    lines.push(`### Intent ${result.id}: ${result.outcome}`);
    lines.push("");
    lines.push(result.text);
    lines.push("");
    lines.push(`Strict expected-field score: ${result.strict_expected_passed ? "PASS" : "FAIL"}`);
    if (result.fail_reasons.length > 0) {
      lines.push(`Fail reasons: ${result.fail_reasons.join("; ")}`);
    }
    if (result.request_checks.length > 0) {
      lines.push(
        `Request checks: ${result.request_checks
          .map((check) => `${check.field} ${check.passed ? "PASS" : "FAIL"} (${check.detail})`)
          .join("; ")}`,
      );
    }
    if (result.availability_note) {
      lines.push("");
      lines.push(
        `Availability-aware: ${result.availability_aware_passed ? "PASS" : "FAIL"}. ${result.availability_note}`,
      );
    }
    lines.push("");
  }
  lines.push("## Blocked or unrun cases");
  lines.push("");
  if (blocked.length === 0) {
    lines.push("None.");
    lines.push("");
  }
  for (const result of blocked) {
    lines.push(`### Intent ${result.id}: ${result.outcome}`);
    lines.push("");
    lines.push(result.text);
    lines.push("");
    lines.push(`Strict expected-field score: ${result.strict_expected_passed ? "PASS" : "FAIL"} (not a completed pass)`);
    if (result.fail_reasons.length > 0) {
      lines.push(`Notes: ${result.fail_reasons.join("; ")}`);
    }
    lines.push("");
  }
  await writeFile(mdPath, `${lines.join("\n")}\n`);
  return { jsonPath, csvPath, mdPath, metrics };
}

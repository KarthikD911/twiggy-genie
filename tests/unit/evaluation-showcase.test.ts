import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_COMBINED_ARTIFACT, sanitizeCombinedFile, sanitizeFinalArtifact } from "../../apps/server/src/evaluation/sanitize.ts";
import { emptyShowcase, loadShowcaseSummary } from "../../apps/server/src/evaluation/showcase.ts";

describe("evaluation showcase summary", () => {
  it("loads the sanitized 25-case summary without secrets or raw traces", () => {
    const summary = loadShowcaseSummary();
    expect(summary.available).toBe(true);
    expect([25, 40]).toContain(summary.completed_intents);
    expect((summary.strict_passes ?? 0) + (summary.strict_failures ?? 0)).toBe(summary.completed_intents);
    expect(summary.cases).toHaveLength(summary.completed_intents!);
    if (summary.completed_intents === 25) {
      expect(summary.strict_passes).toBe(24);
      expect(summary.strict_failures).toBe(1);
      expect(summary.intent_5?.availability_aware_passed).toBe(true);
      expect(summary.token_usage).toBe("unavailable");
      expect(summary.estimated_cost).toBe("unavailable");
      expect(summary.batches?.[0]?.git_dirty).toBe(true);
      expect(summary.batches?.[1]?.git_dirty).toBe(false);
    } else {
      expect(summary.batches?.[0]?.git_dirty).toBe(false);
    }
    expect(summary.later_checks?.some((check) => check.id === "closed_restaurant_public_failure")).toBe(true);
    expect(summary.later_checks?.some((check) => check.id === "closed_restaurant_public_recheck")).toBe(true);
    expect(summary.later_checks?.some((check) => check.id === "public_prompt_injection_check")).toBe(true);
    expect(summary.later_checks?.some((check) => check.id === "public_duplicate_dish_id_check")).toBe(true);
    expect(JSON.stringify(summary)).not.toMatch(/AUTH_SECRET|LLM_API_KEY|Bearer |postgres:\/\//);
    expect(JSON.stringify(summary)).not.toContain("order something spicy");
    expect(JSON.stringify(summary)).not.toContain("\"trace\"");
  });

  it("derives the committed summary from the saved combined artifact when that artifact is present", () => {
    const artifact = resolve(process.cwd(), DEFAULT_COMBINED_ARTIFACT);
    if (!existsSync(artifact)) {
      expect(loadShowcaseSummary().available).toBe(true);
      return;
    }
    const derived = sanitizeCombinedFile(process.cwd());
    const committed = JSON.parse(readFileSync(resolve(process.cwd(), "evals/showcase-summary.json"), "utf8"));
    if (committed.completed_intents === 25) expect(committed).toEqual(derived);
    expect(derived.strict_passes).toBe(24);
    expect(derived.strict_failures).toBe(1);
    expect(derived.batches?.[0]?.git_dirty).toBe(true);
    expect(derived.token_usage).toBe("unavailable");
  });

  it("returns an honest empty state when the summary file is missing", () => {
    const root = mkdtempSync(join(tmpdir(), "twiggy-showcase-"));
    const summary = loadShowcaseSummary(root);
    expect(summary).toEqual(emptyShowcase("Saved evaluation results are not available in this deployment."));
  });

  it("withholds a summary that fails the secret scan", () => {
    const root = mkdtempSync(join(tmpdir(), "twiggy-showcase-secret-"));
    const evalsDir = join(root, "evals");
    mkdirSync(evalsDir);
    writeFileSync(join(evalsDir, "showcase-summary.json"), JSON.stringify({ available: true, cases: [{ id: 1 }], note: "AUTH_SECRET=do-not-show" }));
    const summary = loadShowcaseSummary(root);
    expect(summary.available).toBe(false);
    expect(summary.empty_reason).toContain("publication scan");
  });

  it("withholds a summary that still contains raw traces", () => {
    const root = mkdtempSync(join(tmpdir(), "twiggy-showcase-trace-"));
    const evalsDir = join(root, "evals");
    mkdirSync(evalsDir);
    writeFileSync(join(evalsDir, "showcase-summary.json"), JSON.stringify({ available: true, cases: [{ id: 1 }], trace: { turns: [] } }));
    const summary = loadShowcaseSummary(root);
    expect(summary.available).toBe(false);
    expect(summary.empty_reason).toContain("publication scan");
  });
});

it("publishes only complete final artifacts, never raw intent data", () => {
  const artifact = {
    config: { final_run: true, git_dirty: false, git_commit: "a".repeat(40), intents_sha256: "b".repeat(64), selected_ids: Array.from({ length: 40 }, (_, i) => i + 1) },
    metrics: { completed: 40, passed: 39, behavior_failed: 1, attempted_before_approval: 0, blocked_actions: 0, persisted_violations: 0, constraint_violation_count: 0, token_usage: "unavailable", estimated_cost_usd: "unavailable" },
    cases: Array.from({ length: 40 }, (_, i) => ({ id: i + 1, outcome: i === 4 ? "behavior_failed" : "passed", tool_calls: 1, latency_ms: 10, text: "private fixture", trace: { secret: "private fixture" } })),
  };
  const summary = sanitizeFinalArtifact(artifact, "/private/example.json");
  expect(summary.completed_intents).toBe(40);
  expect(summary.strict_passes).toBe(39);
  expect(summary.source_artifact).toBe("example.json");
  expect(JSON.stringify(summary)).not.toContain("private fixture");
  expect(() => sanitizeFinalArtifact({ ...artifact, cases: artifact.cases.slice(0, 39) }, "example.json")).toThrow();
  expect(() => sanitizeFinalArtifact({ ...artifact, config: { ...artifact.config, git_dirty: true } }, "example.json")).toThrow();
  expect(() => sanitizeFinalArtifact({ ...artifact, metrics: { ...artifact.metrics, passed: 40 } }, "example.json")).toThrow();
});

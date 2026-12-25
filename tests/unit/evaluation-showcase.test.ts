import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_COMBINED_ARTIFACT, sanitizeCombinedFile } from "../../apps/server/src/evaluation/sanitize.ts";
import { emptyShowcase, loadShowcaseSummary } from "../../apps/server/src/evaluation/showcase.ts";

describe("evaluation showcase summary", () => {
  it("loads the sanitized 25-case summary without secrets or raw traces", () => {
    const summary = loadShowcaseSummary();
    expect(summary.available).toBe(true);
    expect(summary.completed_intents).toBe(25);
    expect(summary.strict_passes).toBe(24);
    expect(summary.strict_failures).toBe(1);
    expect(summary.intent_5?.availability_aware_passed).toBe(true);
    expect(summary.token_usage).toBe("unavailable");
    expect(summary.estimated_cost).toBe("unavailable");
    expect(summary.batches?.[0]?.git_dirty).toBe(true);
    expect(summary.batches?.[1]?.git_dirty).toBe(false);
    expect(summary.cases).toHaveLength(25);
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
    expect(committed).toEqual(derived);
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

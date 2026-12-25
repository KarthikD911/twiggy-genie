import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { writeResults } from "./report.js";
import type { CaseResult } from "./types.js";

type EvalPayload = {
  generated_at?: string;
  config?: Record<string, unknown>;
  cases?: CaseResult[];
};

function completed(result: CaseResult): boolean {
  return result.outcome === "passed" || result.outcome === "behavior_failed";
}

async function main() {
  const inputs = process.argv.slice(2);
  if (inputs.length === 0) {
    throw new Error("Usage: tsx scripts/eval/combine.ts evals/results/<run>.json [evals/results/<run>.json...]");
  }

  const byId = new Map<number, { result: CaseResult; source: string }>();
  const sources: Array<Record<string, unknown>> = [];

  for (const input of inputs) {
    const payload = JSON.parse(await readFile(resolve(input), "utf8")) as EvalPayload;
    sources.push({
      path: input,
      generated_at: payload.generated_at ?? null,
      git_commit: payload.config?.git_commit ?? null,
      git_dirty: payload.config?.git_dirty ?? null,
      provider: payload.config?.provider ?? null,
      model: payload.config?.model ?? null,
      resume_from: payload.config?.resume_from ?? null,
      concurrency: payload.config?.concurrency ?? null,
      llm_max_requests_per_minute: payload.config?.llm_max_requests_per_minute ?? null,
    });
    for (const result of payload.cases ?? []) {
      const existing = byId.get(result.id);
      if (!existing) {
        byId.set(result.id, { result, source: input });
        continue;
      }
      if (completed(result) && !completed(existing.result)) {
        byId.set(result.id, { result, source: input });
      } else if (completed(result) && completed(existing.result)) {
        byId.set(result.id, { result, source: input });
      }
    }
  }

  const results = [...byId.values()]
    .sort((left, right) => left.result.id - right.result.id)
    .map((entry) => entry.result);
  const completedCount = results.filter(completed).length;
  const stamp = `eval-combined-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const written = await writeResults({
    outDir: resolve(process.cwd(), "evals/results"),
    stamp,
    config: {
      date: new Date().toISOString(),
      combination: "later completed results replace earlier blocked or unrun results for the same intent id",
      sources,
      provider: sources.every((source) => source.provider === sources[0]?.provider) ? sources[0]?.provider : "mixed",
      model: sources.every((source) => source.model === sources[0]?.model) ? sources[0]?.model : "mixed",
      completed_cases: completedCount,
      required_completed_cases: 25,
    },
    results,
    selectedCount: results.length,
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        summary: written.mdPath,
        json: written.jsonPath,
        completed_cases: completedCount,
        required_completed_cases: 25,
        meets_minimum: completedCount >= 25,
      },
      null,
      2,
    )}\n`,
  );
}

void main();

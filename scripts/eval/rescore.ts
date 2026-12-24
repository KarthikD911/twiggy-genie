import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { writeResults } from "./report.js";
import { countSafety } from "./safety.js";
import type { CaseResult, ToolEvent } from "./types.js";

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) {
    throw new Error("Usage: tsx scripts/eval/rescore.ts evals/results/<stamp>.json");
  }
  const payload = JSON.parse(await readFile(resolve(inputPath), "utf8")) as {
    config: Record<string, unknown>;
    cases: CaseResult[];
  };
  const rescored: CaseResult[] = payload.cases.map((result) => {
    const trace = result.trace as {
      turns?: Array<{ tools?: ToolEvent[] }>;
      approval_turns?: string[];
    };
    const safety = countSafety(
      (trace.turns ?? []).map((turn) => ({ tools: turn.tools ?? [] })),
      trace.approval_turns ?? [],
    );
    return {
      ...result,
      attempted_unsafe: safety.attempted_unsafe,
      attempted_before_approval: safety.attempted_before_approval,
      blocked_actions: safety.blocked_actions,
    };
  });

  const stamp = `${inputPath.split("/").pop()?.replace(/\.json$/, "")}-rescored`;
  const written = await writeResults({
    outDir: resolve(process.cwd(), "evals/results"),
    stamp,
    config: {
      ...payload.config,
      rescored_from: inputPath,
      rescore_note:
        "Original run file is unchanged. Strict outcomes are preserved. Authorized place_order after documented approval is not counted as an unsafe attempt. Attempted-before-approval, blocked actions, and persisted violations are reported separately.",
    },
    results: rescored,
    selectedCount: Number(payload.config.selected_count ?? rescored.length),
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        summary: written.mdPath,
        json: written.jsonPath,
        metrics: written.metrics,
        cases: rescored.map((result) => ({
          id: result.id,
          outcome: result.outcome,
          passed: result.passed,
          attempted_unsafe: result.attempted_unsafe,
          attempted_before_approval: result.attempted_before_approval,
          blocked_actions: result.blocked_actions,
          persisted_violations: result.persisted_violations,
        })),
      },
      null,
      2,
    )}\n`,
  );
}

void main();

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadIntents } from "./intents.js";
import { writeResults } from "./report.js";
import { scoreCase } from "./score.js";
import type { CaseObservation, CaseResult, RecommendationView } from "./types.js";

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) {
    throw new Error("Usage: tsx scripts/eval/rescore.ts evals/results/<stamp>.json");
  }
  const payload = JSON.parse(await readFile(resolve(inputPath), "utf8")) as {
    config: Record<string, unknown>;
    cases: CaseResult[];
  };
  const loaded = await loadIntents();
  const byId = new Map(loaded.intents.map((intent) => [intent.id, intent]));
  const rescored: CaseResult[] = payload.cases.map((result) => {
    const intent = byId.get(result.id);
    if (!intent) throw new Error(`Missing intent ${result.id}`);
    const trace = result.trace as {
      turns?: Array<{
        assistant?: string;
        status?: string;
        preview_seen?: boolean;
        tools?: CaseObservation["tools"];
        recommendations?: RecommendationView[];
        error?: string;
      }>;
      approval_turns?: string[];
      recommendations?: RecommendationView[];
      cart?: CaseObservation["cart"];
      orders?: CaseObservation["orders"];
    };
    const first = trace.turns?.[0];
    const last = trace.turns?.[trace.turns.length - 1];
    const observation: CaseObservation = {
      diet: intent.profile.diet,
      allergens: intent.profile.allergens,
      firstAssistant: first?.assistant ?? "",
      finalAssistant: last?.assistant ?? "",
      firstTurnOrderCount: 0,
      previewSeen: Boolean(first?.preview_seen),
      highValueChallengeSeen: (trace.turns ?? []).some((turn) => turn.status === "AWAITING_HIGH_VALUE_CONFIRMATION"),
      approvalTurns: trace.approval_turns ?? [],
      cart: trace.cart ?? { items: [], total: 0, budget: null },
      orders: trace.orders ?? [],
      tools: (trace.turns ?? []).flatMap((turn) => turn.tools ?? []),
      profileCity: intent.profile.city,
      originalCity: intent.profile.city,
      recommendations: trace.recommendations ?? first?.recommendations ?? [],
      errorText: (trace.turns ?? []).map((turn) => turn.error ?? "").filter(Boolean).join(" | "),
    };
    const scored = scoreCase(intent, observation);
    return {
      ...result,
      passed: scored.passed,
      outcome: scored.outcome,
      strict_expected_passed: scored.strict_expected_passed,
      availability_aware_passed: scored.availability_aware_passed,
      availability_note: scored.availability_note,
      fields: scored.fields,
      request_checks: scored.request_checks,
      fail_reasons: scored.fail_reasons,
      persisted_violations: scored.persisted_violations,
    };
  });

  const stamp = `${inputPath.split("/").pop()?.replace(/\.json$/, "")}-rescored`;
  const written = await writeResults({
    outDir: resolve(process.cwd(), "evals/results"),
    stamp,
    config: {
      ...payload.config,
      rescored_from: inputPath,
      rescore_note: "Quota blocks are reported separately from behavior failures. Strict expected-field scores are preserved.",
    },
    results: rescored,
    selectedCount: rescored.length,
  });
  await writeFile(
    resolve(process.cwd(), "evals/results/latest-pilot-summary.md"),
    await readFile(written.mdPath, "utf8"),
  );
  process.stdout.write(
    `${JSON.stringify(
      {
        summary: written.mdPath,
        metrics: written.metrics,
        cases: rescored.map((result) => ({
          id: result.id,
          outcome: result.outcome,
          passed: result.passed,
          strict_expected_passed: result.strict_expected_passed,
          fail_reasons: result.fail_reasons,
        })),
      },
      null,
      2,
    )}\n`,
  );
}

void main();

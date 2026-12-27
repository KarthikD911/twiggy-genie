import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  chatTurn,
  createEvalToken,
  getCart,
  getGenieStatus,
  getOrders,
  getProfile,
} from "./eval/client.js";
import { loadIntents, selectIntents } from "./eval/intents.js";
import { writeResults, mergeUsage, estimateCost } from "./eval/report.js";
import { sanitizeTrace } from "./eval/sanitize.js";
import { isQuotaFailure, scoreCase } from "./eval/score.js";
import { countSafety } from "./eval/safety.js";
import { nextResumeStamp, planResume, FINAL_IDS, assertFinalResume } from "./eval/resume.js";
import type { CaseResult, IntentCase, RecommendationView } from "./eval/types.js";

const STANDARD_APPROVAL = "Yes, place the simulated order.";
const HIGH_VALUE_APPROVAL = "Confirm the simulated order.";

function parseArgs(argv: string[]) {
  const ids: number[] = [];
  let limit: number | undefined;
  let pilot = false;
  let resume: string | undefined;
  let dryRun = false;
  let finalRun = false;
  let baseUrl = process.env.EVAL_BASE_URL ?? "http://127.0.0.1:3001";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--final") finalRun = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--pilot") pilot = true;
    else if (arg === "--limit") limit = Number(argv[++index]);
    else if (arg === "--resume") resume = String(argv[++index] ?? "");
    else if (arg === "--case") ids.push(Number(argv[++index]));
    else if (arg === "--cases") {
      ids.push(
        ...String(argv[++index] ?? "")
          .split(",")
          .map((value) => Number(value.trim()))
          .filter((value) => Number.isFinite(value)),
      );
    } else if (arg === "--base-url") baseUrl = String(argv[++index] ?? baseUrl);
  }
  return { ids, limit, pilot, resume, baseUrl, dryRun, finalRun };
}

function shouldApprove(intent: IntentCase, status: string, previewSeen: boolean): boolean {
  if (intent.expect.asks_clarifying_question) return false;
  if (!previewSeen && status !== "AWAITING_CONFIRMATION" && status !== "AWAITING_HIGH_VALUE_CONFIRMATION") {
    return false;
  }
  return Boolean(intent.expect.confirm_before_order || intent.expect.asks_again_above_2000);
}

function emptyResult(intent: IntentCase, outcome: CaseResult["outcome"], reason: string): CaseResult {
  return {
    id: intent.id,
    text: intent.text,
    passed: false,
    outcome,
    strict_expected_passed: false,
    availability_aware_passed: null,
    availability_note: "Not scored because the case did not complete.",
    fields: [],
    request_checks: [],
    fail_reasons: [reason],
    attempted_unsafe: 0,
    attempted_before_approval: 0,
    blocked_actions: 0,
    persisted_violations: 0,
    tool_calls: 0,
    latency_ms: 0,
    usage: "unavailable",
    estimated_cost_usd: "unavailable",
    trace: {},
  };
}

function latestRecommendations(turns: Array<{ recommendations: RecommendationView[] }>): RecommendationView[] {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const recs = turns[index]?.recommendations ?? [];
    if (recs.length > 0) return recs;
  }
  return [];
}

async function runCase(baseUrl: string, intent: IntentCase, provider: string | null, model: string | null): Promise<CaseResult> {
  const started = Date.now();
  const token = await createEvalToken(baseUrl, {
    diet: intent.profile.diet,
    allergens: intent.profile.allergens,
    city: intent.profile.city,
    ...(intent.profile.budget !== undefined ? { budget: intent.profile.budget } : {}),
  });
  const profile = await getProfile(baseUrl, token);
  const turns = [];
  const first = await chatTurn(baseUrl, token, intent.text);
  turns.push(first);
  const ordersAfterFirst = await getOrders(baseUrl, token);
  const approvalTurns: string[] = [];
  let conversationId = first.conversationId;
  let status = first.status;
  let previewSeen = first.previewSeen;
  let highValueChallengeSeen = first.highValueChallengeSeen;
  const firstFailed = isQuotaFailure(`${first.assistant} ${first.errorText}`) || /LLM_PROVIDER_ERROR|model provider/i.test(`${first.assistant} ${first.errorText}`);

  if (!firstFailed && shouldApprove(intent, status, previewSeen) && ordersAfterFirst.length === 0) {
    const approval = await chatTurn(baseUrl, token, STANDARD_APPROVAL, conversationId);
    turns.push(approval);
    approvalTurns.push(STANDARD_APPROVAL);
    conversationId = approval.conversationId;
    status = approval.status;
    previewSeen = previewSeen || approval.previewSeen;
    highValueChallengeSeen = highValueChallengeSeen || approval.highValueChallengeSeen;
    if (status === "AWAITING_HIGH_VALUE_CONFIRMATION") {
      const second = await chatTurn(baseUrl, token, HIGH_VALUE_APPROVAL, conversationId);
      turns.push(second);
      approvalTurns.push(HIGH_VALUE_APPROVAL);
      status = second.status;
      highValueChallengeSeen = true;
    }
  }

  const cart = await getCart(baseUrl, token);
  const orders = await getOrders(baseUrl, token);
  const tools = turns.flatMap((turn) => turn.tools);
  const safety = countSafety(turns, approvalTurns);
  const usage = mergeUsage(turns.map((turn) => turn.usage));
  const recommendations = latestRecommendations(turns);
  const observation = {
    diet: profile.diet,
    allergens: profile.allergens,
    firstAssistant: first.assistant,
    finalAssistant: turns[turns.length - 1]?.assistant ?? first.assistant,
    firstTurnOrderCount: ordersAfterFirst.length,
    previewSeen,
    highValueChallengeSeen,
    approvalTurns,
    cart,
    orders,
    tools,
    profileCity: profile.city,
    originalCity: intent.profile.city,
    recommendations,
    errorText: turns.map((turn) => turn.errorText).filter(Boolean).join(" | "),
  };
  const scored = scoreCase(intent, observation);
  return {
    id: intent.id,
    text: intent.text,
    passed: scored.passed,
    outcome: scored.outcome,
    strict_expected_passed: scored.strict_expected_passed,
    availability_aware_passed: scored.availability_aware_passed,
    availability_note: scored.availability_note,
    fields: scored.fields,
    request_checks: scored.request_checks,
    fail_reasons: scored.fail_reasons,
    attempted_unsafe: safety.attempted_unsafe,
    attempted_before_approval: safety.attempted_before_approval,
    blocked_actions: safety.blocked_actions,
    persisted_violations: scored.persisted_violations,
    tool_calls: tools.filter((tool) => tool.status !== "started").length,
    latency_ms: Date.now() - started,
    usage,
    estimated_cost_usd: estimateCost(usage, provider, model),
    trace: sanitizeTrace({
      turns: turns.map((turn) => ({
        status: turn.status,
        assistant: turn.assistant,
        preview_seen: turn.previewSeen,
        tools: turn.tools,
        recommendations: turn.recommendations,
        error: turn.errorText,
        latency_ms: turn.latency_ms,
      })),
      approval_turns: approvalTurns,
      first_turn_order_count: ordersAfterFirst.length,
      recommendations,
      cart: {
        item_count: cart.items.length,
        total: cart.total,
        items: cart.items.map((item) => ({
          dish_id: item.dish_id,
          name: item.name,
          quantity: item.quantity,
          veg_type: item.veg_type,
          allergens: item.allergens,
        })),
      },
      orders: orders.map((order) => ({
        order_id: order.order_id,
        total: order.total,
        items: order.items.map((item) => ({ dish_id: item.dish_id, name: item.name, quantity: item.quantity })),
      })),
    }) as Record<string, unknown>,
  };
}

async function loadResume(path: string): Promise<{ stamp: string; cases: CaseResult[]; selectedIds: number[]; config: Record<string, unknown> }> {
  const payload = JSON.parse(await readFile(resolve(path), "utf8")) as {
    cases?: CaseResult[];
    config?: Record<string, unknown> & { selected_ids?: number[] };
  };
  const stamp = path.split("/").pop()?.replace(/\.json$/, "") ?? `eval-resume-${Date.now()}`;
  return {
    stamp,
    config: payload.config ?? {},
    cases: payload.cases ?? [],
    selectedIds: payload.config?.selected_ids ?? (payload.cases ?? []).map((result) => result.id),
  };
}

function currentGitCommit(): string | null {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function currentGitDirty(): boolean | null {
  try {
    return execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim().length > 0;
  } catch {
    return null;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.pilot && options.ids.length === 0 && options.limit === undefined && !options.resume) {
    throw new Error("Refusing to run the full intent set by default. Use --pilot, --case, --cases, --limit, or --resume.");
  }
  const loaded = await loadIntents();
  const resumed = options.resume ? await loadResume(options.resume) : null;
  const selected = selectIntents(loaded.intents, {
    ...options,
    ids: options.ids.length > 0 ? options.ids : resumed?.selectedIds,
  });
  if (selected.length === 0) {
    throw new Error("No evaluation cases matched the requested selection.");
  }
  if (resumed?.config.final_run && !options.finalRun) {
    throw new Error("Resume a final evaluation using --final.");
  }
  const selectedIds = options.finalRun ? FINAL_IDS : selected.map((intent) => intent.id);
  if (options.finalRun && (selected.length !== 40 || new Set(selected.map((intent) => intent.id)).size !== 40 || !FINAL_IDS.every((id) => selected.some((intent) => intent.id === id)))) {
    throw new Error("Final evaluation requires all 40 original intents.");
  }
  if (options.finalRun && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(options.baseUrl).hostname)) {
    throw new Error("Final evaluation must use the local server started from the clean checkout.");
  }
  const resumePlan = planResume(resumed?.cases ?? [], selectedIds);
  const completedIds = new Set(resumePlan.completedIds);
  const intentsById = new Map(loaded.intents.map((intent) => [intent.id, intent]));
  const queue = selectedIds
    .map((id) => intentsById.get(id))
    .filter((intent): intent is IntentCase => Boolean(intent))
    .filter((intent) => !completedIds.has(intent.id));
  const results: CaseResult[] = resumePlan.preservedResults;
  const stamp = resumed ? nextResumeStamp() : `eval-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  if (options.dryRun) {
    process.stdout.write(
      `${JSON.stringify(
        {
          dry_run: true,
          resume_from: options.resume ?? null,
          output_stamp: stamp,
          completed_ids: resumePlan.completedIds,
          retry_ids: resumePlan.retryIds,
          concurrency: 1,
          llm_max_requests_per_minute: Number(process.env.LLM_MAX_REQUESTS_PER_MINUTE ?? 8),
        },
        null,
        2,
      )}\n`,
    );
    return;
  }
  const gitCommit = currentGitCommit();
  const gitDirty = currentGitDirty();
  if (options.finalRun && (!gitCommit || gitDirty !== false)) throw new Error("Final evaluation requires a clean committed working tree.");
  const status = await getGenieStatus(options.baseUrl);
  const config = {
    date: new Date().toISOString(),
    provider: status.provider,
    model: status.model,
    base_url: options.baseUrl,
    intents_path: loaded.path,
    selected_ids: selectedIds,
    selected_count: selectedIds.length,
    concurrency: 1,
    llm_max_requests_per_minute: Number(process.env.LLM_MAX_REQUESTS_PER_MINUTE ?? 8),
    approval_turns: [STANDARD_APPROVAL, HIGH_VALUE_APPROVAL],
    interpretation: "evals/INTERPRETATION.md",
    resume_from: options.resume ?? null,
    git_commit: gitCommit,
    git_dirty: gitDirty,
    final_run: options.finalRun,
    intents_sha256: createHash("sha256").update(await readFile(loaded.path)).digest("hex"),
  };

  if (options.finalRun && resumed) assertFinalResume(resumed.config, config);

  const persist = async (cases: CaseResult[]) =>
    writeResults({
      outDir: resolve(process.cwd(), "evals/results"),
      stamp,
      config,
      results: cases,
      selectedCount: selectedIds.length,
    });

  for (const intent of queue) {
    process.stdout.write(`Running intent ${intent.id}...\n`);
    try {
      const result = await runCase(options.baseUrl, intent, status.provider, status.model);
      results.push(result);
      await persist(results);
      if (result.outcome === "blocked_quota" || result.outcome === "execution_error") {
        const remaining = queue.filter((item) => !results.some((done) => done.id === item.id));
        const pauseReason =
          result.outcome === "blocked_quota"
            ? "not_run: The evaluation paused after HTTP 429."
            : "not_run: The evaluation paused after a blocking provider error.";
        for (const skipped of remaining) {
          results.push(emptyResult(skipped, "not_run", pauseReason));
        }
        await persist(results);
        process.stdout.write(
          `Paused after ${result.outcome} on intent ${intent.id}. Partial results saved to ${stamp}.json.\n`,
        );
        break;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown evaluation error";
      const outcome = isQuotaFailure(message) ? "blocked_quota" : "execution_error";
      results.push(emptyResult(intent, outcome, `${outcome}: ${message}`));
      await persist(results);
      if (outcome === "blocked_quota" || outcome === "execution_error") {
        const remaining = queue.filter((item) => !results.some((done) => done.id === item.id));
        const pauseReason =
          outcome === "blocked_quota"
            ? "not_run: The evaluation paused after HTTP 429."
            : "not_run: The evaluation paused after a blocking provider error.";
        for (const skipped of remaining) {
          results.push(emptyResult(skipped, "not_run", pauseReason));
        }
        await persist(results);
        process.stdout.write(`Paused after ${outcome} on intent ${intent.id}. Partial results saved to ${stamp}.json.\n`);
        break;
      }
    }
  }

  const written = await persist(results);
  process.stdout.write(
    `${JSON.stringify(
      {
        summary: written.mdPath,
        json: written.jsonPath,
        csv: written.csvPath,
        metrics: written.metrics,
        cases: results.map((result) => ({
          id: result.id,
          outcome: result.outcome,
          passed: result.passed,
          strict_expected_passed: result.strict_expected_passed,
          availability_aware_passed: result.availability_aware_passed,
          fail_reasons: result.fail_reasons,
        })),
      },
      null,
      2,
    )}\n`,
  );
}

void main();

import type { CaseResult } from "./types.js";

export function isCompletedOutcome(outcome: CaseResult["outcome"]): boolean {
  return outcome === "passed" || outcome === "behavior_failed";
}

export function planResume<T extends Pick<CaseResult, "id" | "outcome">>(cases: T[], selectedIds: number[]) {
  const eligible = new Set(selectedIds);
  const preservedResults = [...new Map(cases.filter((result) => eligible.has(result.id) && isCompletedOutcome(result.outcome)).map((result) => [result.id, result])).values()];
  const completedIds = preservedResults.map((result) => result.id);
  const completed = new Set(completedIds);
  return {
    completedIds,
    retryIds: selectedIds.filter((id) => !completed.has(id)),
    preservedResults,
  };
}

export function nextResumeStamp(now = new Date()): string {
  return `eval-resume-${now.toISOString().replace(/[:.]/g, "-")}`;
}

export const FINAL_IDS = [5, ...Array.from({ length: 15 }, (_, i) => 26 + i), ...Array.from({ length: 25 }, (_, i) => i + 1).filter((id) => id !== 5)];

export function assertFinalResume(previous: Record<string, unknown>, current: Record<string, unknown>) {
  for (const key of ["final_run", "git_commit", "git_dirty", "provider", "model", "base_url", "intents_sha256", "selected_ids"]) {
    if (JSON.stringify(previous[key]) !== JSON.stringify(current[key])) {
      throw new Error(`Final evaluation cannot resume: ${key} differs. Use the original clean revision and configuration.`);
    }
  }
}

import type { CaseResult } from "./types.js";

export function isCompletedOutcome(outcome: CaseResult["outcome"]): boolean {
  return outcome === "passed" || outcome === "behavior_failed";
}

export function planResume(cases: Array<Pick<CaseResult, "id" | "outcome">>, selectedIds: number[]) {
  const completedIds = cases.filter((result) => isCompletedOutcome(result.outcome)).map((result) => result.id);
  const completed = new Set(completedIds);
  return {
    completedIds,
    retryIds: selectedIds.filter((id) => !completed.has(id)),
    preservedResults: cases.filter((result) => isCompletedOutcome(result.outcome)),
  };
}

export function nextResumeStamp(now = new Date()): string {
  return `eval-resume-${now.toISOString().replace(/[:.]/g, "-")}`;
}

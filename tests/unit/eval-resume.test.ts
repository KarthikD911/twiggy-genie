import { describe, expect, it } from "vitest";
import { nextResumeStamp, planResume, FINAL_IDS, assertFinalResume } from "../../scripts/eval/resume.ts";

describe("evaluation resume selection", () => {
  it("keeps completed cases and retries blocked, errored, and unrun cases", () => {
    const saved = [
      { id: 1, outcome: "passed" as const },
      { id: 2, outcome: "passed" as const },
      { id: 3, outcome: "blocked_quota" as const },
      { id: 4, outcome: "not_run" as const },
      { id: 5, outcome: "execution_error" as const },
      { id: 6, outcome: "behavior_failed" as const },
    ];
    const plan = planResume(saved, [1, 2, 3, 4, 5, 6]);
    expect(plan.completedIds).toEqual([1, 2, 6]);
    expect(plan.retryIds).toEqual([3, 4, 5]);
  });

  it("plans a synthetic paused batch without rerunning completed cases", () => {
    // Test the resume algorithm without requiring or publishing a private
    // historical evaluation artifact. These are fixture outcomes, not scores.
    const selectedIds = Array.from({ length: 10 }, (_, i) => i + 1);
    const saved = selectedIds.map((id) => ({
      id, outcome: id <= 2 ? "passed" as const : id === 3 ? "blocked_quota" as const : "not_run" as const,
    }));
    const plan = planResume(saved, selectedIds);
    expect(plan.completedIds).toEqual([1, 2]);
    expect(plan.retryIds).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    expect(nextResumeStamp(new Date("2026-12-24T23:00:00.000Z"))).toBe("eval-resume-2026-12-24T23-00-00-000Z");
    expect(nextResumeStamp()).not.toBe("eval-2026-12-24T22-36-31-414Z");
  });
});

it("prioritizes the missing intents and earlier strict failure without duplicates", () => {
  expect(FINAL_IDS.slice(0, 16)).toEqual([5, ...Array.from({ length: 15 }, (_, i) => 26 + i)]);
  expect(new Set(FINAL_IDS).size).toBe(40);
  const plan = planResume([{ id: 1, outcome: "passed" }, { id: 1, outcome: "passed" }, { id: 41, outcome: "passed" }], FINAL_IDS);
  expect(plan.completedIds).toEqual([1]);
  expect(plan.retryIds).toHaveLength(39);
  expect(() => assertFinalResume({ git_commit: "old" }, { git_commit: "new" })).toThrow("git_commit");
});

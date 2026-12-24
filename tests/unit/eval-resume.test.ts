import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { nextResumeStamp, planResume } from "../../scripts/eval/resume.ts";
import type { CaseResult } from "../../scripts/eval/types.ts";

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

  it("plans the paused batch without rerunning intents 1 and 2", async () => {
    const payload = JSON.parse(
      await readFile(resolve("evals/results/eval-2026-12-24T22-36-31-414Z.json"), "utf8"),
    ) as { cases: CaseResult[]; config: { selected_ids: number[] } };
    const plan = planResume(payload.cases, payload.config.selected_ids);
    expect(plan.completedIds).toEqual([1, 2]);
    expect(plan.retryIds).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    expect(nextResumeStamp(new Date("2026-12-24T23:00:00.000Z"))).toBe("eval-resume-2026-12-24T23-00-00-000Z");
    expect(nextResumeStamp()).not.toBe("eval-2026-12-24T22-36-31-414Z");
  });
});

# Evaluation continuity

## Completed first batch

The original paused run remains:

`evals/results/eval-2026-12-24T22-36-31-414Z.json`

The completed resume run is:

`evals/results/eval-resume-2026-12-24T23-00-32-457Z.json`

That resume kept intents 1 and 2 and completed intents 3–10. Intents 1 and 2 still carry the old unsafe-action counts in the resume file. Use a safety rescore of the resume file before combining.

## Next batch

The scoring plan for intents 11–25 is `evals/BATCH2_PLAN.md`. The prepared command is:

```bash
npm run eval -- --cases 11,12,13,14,15,16,17,18,19,20,21,22,23,24,25
```

Do not start that command until the current code is committed or the dirty working tree is accepted and recorded.

## Combining the two runs

1. Rescore the completed resume file so intents 1 and 2 use the corrected safety metric:

```bash
npx tsx scripts/eval/rescore.ts evals/results/eval-resume-2026-12-24T23-00-32-457Z.json
```

2. After batch 2 finishes, combine the rescored first batch with the new run:

```bash
npx tsx scripts/eval/combine.ts \
  evals/results/eval-resume-2026-12-24T23-00-32-457Z-rescored.json \
  evals/results/<batch-2-stamp>.json
```

The combiner keeps one result per intent ID. Strict `passed` and `behavior_failed` outcomes both count as completed. Availability-aware notes stay separate and do not rewrite the strict score. Blocked and unrun cases do not count toward 25.

The combined report must keep:

- each source path, git commit, and dirty-tree flag
- strict outcomes
- availability-aware notes
- corrected safety counts
- average tool calls and latency across completed cases

Do not combine the uncorrected resume file if the report needs the fixed safety metric for intents 1 and 2.

## Code versions

The first public commit is `daaf3d282eac3dddbd43ed2f62f22f722f573e37`. The completed first batch ran with that commit and a dirty working tree. A later batch should record its own commit and dirty flag.

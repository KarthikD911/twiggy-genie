# Evaluation continuity

> Historical evaluation record. The subsequent 40-case run is summarized in the [README](../README.md#evaluation-results) and the [sanitized showcase](showcase-summary.json). Historical observations and limitations are retained separately.

## Completed first batch

The original paused run remains:

`evals/results/eval-2026-12-24T22-36-31-414Z.json`

The completed resume run is:

`evals/results/eval-resume-2026-12-24T23-00-32-457Z.json`

The safety-rescored resume file is:

`evals/results/eval-resume-2026-12-24T23-00-32-457Z-rescored.json`

Batch 1 ran on `daaf3d282eac3dddbd43ed2f62f22f722f573e37` with a dirty working tree. Intents 1 and 2 were preserved from the paused run. The resume file records an 8-request-per-minute limiter, but those two preserved cases came from the earlier unpaced run.

## Completed second batch

Intents 11–25 completed in:

`evals/results/eval-2026-12-24T23-22-16-042Z.json`

That run used commit `102a6e0efb8ac99e5ef93f6f38ca6eeb7ecbee1e`, a clean working tree, concurrency 1, and the 8-request-per-minute limiter.

## Combined 25-case report

The combined report uses the safety-rescored batch-1 file and the completed batch-2 file:

`evals/results/eval-combined-2026-12-24T23-35-10-015Z.json`

Public summary: [COMBINED_RESULTS.md](COMBINED_RESULTS.md)

The combination keeps 25 distinct completed intent IDs. Intent 5 remains a strict failure. Availability-aware notes stay separate. Token usage and cost remain unavailable.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { findRepoRoot } from "@twiggy/database";
import { DEFAULT_COMBINED_ARTIFACT, sanitizeCombinedFile } from "../apps/server/src/evaluation/sanitize.ts";

const root = findRepoRoot();
const source = process.argv[2] ?? DEFAULT_COMBINED_ARTIFACT;
const summary = sanitizeCombinedFile(root, source);
const output = resolve(root, "evals/showcase-summary.json");
writeFileSync(output, `${JSON.stringify(summary, null, 2)}\n`);
process.stdout.write(`Wrote sanitized showcase summary from ${source}\n`);

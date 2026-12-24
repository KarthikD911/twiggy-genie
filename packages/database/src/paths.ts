import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function isRepoRoot(dir: string): boolean {
  return (
    existsSync(resolve(dir, "package.json")) &&
    existsSync(resolve(dir, "apps", "server", "package.json")) &&
    existsSync(resolve(dir, "packages", "database", "package.json"))
  );
}

function walkForRoot(startDir: string): string | null {
  let current = startDir;
  while (true) {
    if (isRepoRoot(current)) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function findRepoRoot(startDir = process.cwd()): string {
  const fromStart = walkForRoot(startDir);
  if (fromStart) {
    return fromStart;
  }

  const fromModule = walkForRoot(dirname(fileURLToPath(import.meta.url)));
  if (fromModule) {
    return fromModule;
  }

  throw new Error("Could not find the Twiggy Genie repository root.");
}

export function datasetDir(repoRoot = findRepoRoot()): string {
  return resolve(repoRoot, "data");
}

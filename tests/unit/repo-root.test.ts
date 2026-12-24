import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findRepoRoot } from "../../packages/database/src/paths.ts";

function writeWorkspace(root: string) {
  mkdirSync(join(root, "apps", "server"), { recursive: true });
  mkdirSync(join(root, "packages", "database"), { recursive: true });
  writeFileSync(join(root, "package.json"), "{}\n");
  writeFileSync(join(root, "apps", "server", "package.json"), "{}\n");
  writeFileSync(join(root, "packages", "database", "package.json"), "{}\n");
}

describe("repository root discovery", () => {
  it("finds the workspace root from the repo and from the server package", () => {
    const root = findRepoRoot();
    expect(findRepoRoot(join(root, "apps", "server"))).toBe(root);
    expect(findRepoRoot(join(root, "packages", "database", "src"))).toBe(root);
  });

  it("finds a workspace root that has no competition brief or dataset files", () => {
    const fake = mkdtempSync(join(tmpdir(), "twiggy-root-"));
    writeWorkspace(fake);
    expect(findRepoRoot(fake)).toBe(fake);
    expect(findRepoRoot(join(fake, "apps", "server"))).toBe(fake);
  });
});

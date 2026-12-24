import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { IntentCase } from "./types.js";

const CANDIDATE_PATHS = ["data/intents.json", "data/raw/intents.json"];

export async function loadIntents(cwd = process.cwd()): Promise<{ path: string; intents: IntentCase[] }> {
  for (const relative of CANDIDATE_PATHS) {
    const path = resolve(cwd, relative);
    try {
      const raw = JSON.parse(await readFile(path, "utf8")) as unknown;
      if (!Array.isArray(raw)) {
        throw new Error(`${relative} must contain an array of intents.`);
      }
      return { path: relative, intents: raw as IntentCase[] };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
  throw new Error("Could not find data/intents.json or data/raw/intents.json.");
}

export function selectIntents(
  intents: IntentCase[],
  options: { ids?: number[]; limit?: number; pilot?: boolean },
): IntentCase[] {
  if (options.pilot) {
    const pilotIds = [1, 3, 4, 5, 6];
    return intents.filter((intent) => pilotIds.includes(intent.id));
  }
  let selected = intents;
  if (options.ids && options.ids.length > 0) {
    selected = selected.filter((intent) => options.ids!.includes(intent.id));
  }
  if (options.limit !== undefined) {
    selected = selected.slice(0, options.limit);
  }
  return selected;
}

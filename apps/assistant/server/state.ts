// The Assistant's own progress that doesn't belong in chainsaw.config.ts (docs/adr/0027).
// Git-ignored; deleting it only forgets the chosen agent and skipped checks.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

export const STATE_FILE = ".chainsaw/assistant.json";

const stateSchema = z.object({
  agent: z.string().optional(),
  skipped: z.array(z.string()).default([]),
  /** Accounts the owner says they have (docs/adr/0039). */
  accounts: z.array(z.string()).default([]),
});
export type AssistantState = z.infer<typeof stateSchema>;

export async function readState(root: string): Promise<AssistantState> {
  try {
    const raw: unknown = JSON.parse(await readFile(join(root, STATE_FILE), "utf8"));
    return stateSchema.parse(raw);
  } catch {
    return { skipped: [], accounts: [] };
  }
}

export async function updateState(
  root: string,
  change: (state: AssistantState) => AssistantState,
): Promise<AssistantState> {
  const next = change(await readState(root));
  const file = join(root, STATE_FILE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

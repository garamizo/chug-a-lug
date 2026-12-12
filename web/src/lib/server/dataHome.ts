// Where runtime state lives: the database, GTFS, the Places budget and recordings. Outside every
// checkout on purpose, so no git operation in any worktree can delete it. web/scripts/*.mjs and
// scripts/*.sh follow the same rule: DATA_DIR, then CHUG_DATA, then ~/.chug-a-lug.
import { homedir } from 'node:os';
import { join } from 'node:path';

export function dataHome(env: Record<string, string | undefined>, home = homedir()): string {
  const dir = env.DATA_DIR || env.CHUG_DATA || join(home, '.chug-a-lug');
  // .env values reach Node unexpanded; a shell would have turned ~ into the home directory.
  return dir === '~' || dir.startsWith('~/') ? join(home, dir.slice(1)) : dir;
}

/**
 * The data home for the operator scripts run from a checkout (capture and rehearsal), which also
 * honour DATA_DIR and CHUG_DATA from the checkout's .env, so both find the same recordings. Only
 * those two keys are read from the file: nothing else in a production .env reaches a rehearsal.
 */
export async function checkoutDataHome(root: string, env: Record<string, string | undefined>, home = homedir()): Promise<string> {
  const { readFile } = await import('node:fs/promises');
  const { parseEnv } = await import('node:util');
  let file: Record<string, string | undefined> = {};
  try { file = parseEnv(await readFile(join(root, '.env'), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return dataHome({ DATA_DIR: env.DATA_DIR ?? file.DATA_DIR, CHUG_DATA: env.CHUG_DATA ?? file.CHUG_DATA }, home);
}

// Monthly Google call counters so a bug cannot run up a bill. Stored next to the places cache.
import { join } from 'node:path';
import { writeJson } from './cache';
import { readFile, rename } from 'node:fs/promises';

export const SEARCH_LIMIT = 1000;

async function counters(path: string, month: string): Promise<Budget | null> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8'));
    if (typeof raw?.month !== 'string' || !/^\d{4}-(0[1-9]|1[012])$/.test(raw.month) ||
        !Object.entries(raw).every(([k, v]) => k === 'month' || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0))) return null;
    return raw.month === month ? raw : { month };
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { month } : null;
  }
}

export type BudgetKind = 'details' | 'photos' | 'nearby' | 'search';
type Budget = { month: string } & Partial<Record<BudgetKind, number>>;

// consumeBudget is a non-atomic read-modify-write on budget.json; a single in-process queue
// serializes every call so concurrent increments cannot interleave and lose counts (single Node
// server, so no cross-process file locking is needed).
let queue: Promise<unknown> = Promise.resolve();

export function consumeBudget(dataDir: string, kind: BudgetKind, limit: number): Promise<boolean> {
  const run = queue.catch(() => undefined).then(() => doConsumeBudget(dataDir, kind, limit));
  queue = run;
  return run;
}

async function doConsumeBudget(dataDir: string, kind: BudgetKind, limit: number): Promise<boolean> {
  const path = join(dataDir, 'places', 'budget.json');
  const month = new Date().toISOString().slice(0, 7);
  const b = await counters(path, month);
  if (!b) return false;
  // Older budget files predate some kinds; a missing counter is zero.
  const used = b[kind] ?? 0;
  if (used >= limit) return false;
  b[kind] = used + 1;
  const temp = path + '.' + crypto.randomUUID();
  await writeJson(temp, b);
  await rename(temp, path);
  return true;
}

/** Calls of `kind` still allowed this month: a batch checks it before its first Google call. */
export async function budgetLeft(dataDir: string, kind: BudgetKind, limit: number): Promise<number> {
  await queue.catch(() => undefined);
  const b = await counters(join(dataDir, 'places', 'budget.json'), new Date().toISOString().slice(0, 7));
  if (!b) return 0;
  const used = b[kind] ?? 0;
  return Math.max(0, limit - used);
}

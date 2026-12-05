// The pure parts of guide-shots.mjs, kept apart so tests/unit/guideShots.test.ts can check them.
// The screenshots are public: no real person's name and no date may reach one.

/** @type {Record<string, string>} */
const TITLES = { 'Test': 'Naperville Noodles & Tacos', 'Example Route': 'Downtown Classic' };
/** @type {Record<string, string>} */
const AGREED = { 'Test': 'Sam', 'Gui': 'Bob' };
const SPARE = ['Alex', 'Jo', 'Pat', 'Lee', 'Kim', 'Max', 'Ruth', 'Ned', 'Ivy', 'Hal'];

/** An alias for every staging user name: the agreed ones, then made-up names nobody real uses. */
/** @param {string[]} names @returns {Record<string, string>} */
export function aliasesFor(names) {
  /** @type {Record<string, string | undefined>} */
  const out = {};
  const taken = new Set(names);
  let next = 0;
  const spare = () => {
    for (;;) {
      const base = SPARE[next % SPARE.length];
      const name = next < SPARE.length ? base : `${base} ${Math.floor(next / SPARE.length) + 1}`;
      next++;
      if (!taken.has(name) && !Object.values(out).includes(name)) return name;
    }
  };
  for (const n of names) out[n] = AGREED[n] && !taken.has(AGREED[n]) ? AGREED[n] : undefined;
  for (const n of names) out[n] ??= spare();
  return /** @type {Record<string, string>} */ (out);
}

/** Renames route titles and replaces every string that is exactly a user's name, at any depth. */
/** @param {any} value @param {Record<string, string>} aliases @param {string} [key] @returns {any} */
export function sanitize(value, aliases, key = '') {
  if (Array.isArray(value)) return value.map((v) => sanitize(v, aliases, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitize(v, aliases, k)]));
  }
  if (typeof value !== 'string') return value;
  if (key === 'title') return TITLES[value] ?? value;
  return Object.hasOwn(aliases, value) ? aliases[value] : value;
}

// Weekday and month names, whole words only: "Sunset Grill" and "Saturn Bar" keep their names.
export const SCRUB_SOURCE = String.raw`\b(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b,?:?\s*|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}\b)`;
/** @param {string} s */
export const scrubText = (s) => s.replace(new RegExp(SCRUB_SOURCE, 'g'), '');

/** Runs `body` after `move`, and `restore` whatever happens — even when `move` fails after the server applied it. */
/** @param {() => Promise<unknown>} move @param {() => Promise<unknown>} body @param {() => Promise<unknown>} restore */
export async function withRestore(move, body, restore) {
  try { await move(); await body(); }
  finally { await restore(); }
}

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */

/** A viewport box (CSS px) as image pixels relative to the crop `clip` (image px; none = full shot). */
/** @param {Rect} box @param {Rect | undefined} clip @param {number} dpr @returns {Rect} */
export const toImageRect = (box, clip, dpr) => ({
  x: Math.round(box.x * dpr - (clip?.x ?? 0)), y: Math.round(box.y * dpr - (clip?.y ?? 0)),
  width: Math.round(box.width * dpr), height: Math.round(box.height * dpr)
});

/** The smallest rectangle round all of `rects`. */
/** @param {...Rect} rects @returns {Rect} */
export function unionRect(...rects) {
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width)), bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x, y, width: right - x, height: bottom - y };
}

/** Whether `r` lies wholly inside a `w`×`h` image (touching an edge is inside). */
/** @param {Rect} r @param {number} w @param {number} h */
export const rectInside = (r, w, h) => r.x >= 0 && r.y >= 0 && r.x + r.width <= w && r.y + r.height <= h;

/**
 * The clock commands that put staging's clock back as it was when read (`before` at wall time `readAt`),
 * now at wall time `now`: following real time, or at the instant it would have reached, at its speed.
 */
/** @param {{ eventNow: string, rate: number }} before @param {number} readAt @param {number} now @returns {Array<Record<string, unknown>>} */
export function clockBack(before, readAt, now) {
  const at = Date.parse(before.eventNow);
  if (before.rate === 1 && Math.abs(at - readAt) < 60_000) return [{ action: 'follow' }];
  /** @type {Array<Record<string, unknown>>} */
  const cmds = [{ action: 'follow' }, { action: 'seek', at: new Date(at + (now - readAt) * before.rate).toISOString() }];
  if (before.rate === 0) cmds.push({ action: 'pause' });
  else if (before.rate !== 1) cmds.push({ action: 'rate', rate: before.rate });
  return cmds;
}

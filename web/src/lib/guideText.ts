// The family guide's tiny inline markup (`**bold**`, `[[Button]]`) and its date check.
// Spec: docs/superpowers/specs/2026-12-05-family-guide-design.md.

export type Rich = { kind: 'text' | 'bold' | 'button'; text: string };

/** `**x**` → bold, `[[x]]` → a button name; anything else, unmatched markers included, stays text. */
export function parseRich(s: string): Rich[] {
  const out: Rich[] = [];
  const push = (kind: Rich['kind'], text: string) => {
    const last = out[out.length - 1];
    if (kind === 'text' && last?.kind === 'text') last.text += text;
    else if (text) out.push({ kind, text });
  };
  let at = 0;
  for (const m of s.matchAll(/\*\*(.+?)\*\*|\[\[(.+?)\]\]/g)) {
    push('text', s.slice(at, m.index));
    push(m[1] !== undefined ? 'bold' : 'button', m[1] ?? m[2]);
    at = m.index + m[0].length;
  }
  push('text', s.slice(at));
  return out;
}

// The guide is public and must not say when the crawl is. "may" is a date only as "in May" or "May 3";
// three-letter names count only capitalised, so "the sun" and "Decide" pass.
const DATE_PATTERNS = [
  /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi,
  /\b(january|february|march|april|june|july|august|september|october|november|december)\b/gi,
  /\b(Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\b/g,
  /\bin May\b|\bMay\s+\d{1,2}\b/g,
  /\b\d{4}-\d{1,2}-\d{1,2}\b/g,
  /\b\d{1,2}\/\d{1,2}\b/g,
  /\b\d{1,2}(st|nd|rd|th)\b/g
];

/** Every date-like piece of `text`; empty when it names no date. */
export function datesIn(text: string): string[] {
  return DATE_PATTERNS.flatMap((re) => [...text.matchAll(re)].map((m) => m[0]));
}

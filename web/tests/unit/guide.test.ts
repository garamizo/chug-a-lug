import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { datesIn, parseRich } from '../../src/lib/guideText';
import { guide, guideIntro, guideTitle } from '../../src/lib/guide';
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

it('parseRich splits bold and buttons', () => {
  expect(parseRich('Tap [[Continue]] then **wait**.')).toEqual([
    { kind: 'text', text: 'Tap ' }, { kind: 'button', text: 'Continue' },
    { kind: 'text', text: ' then ' }, { kind: 'bold', text: 'wait' }, { kind: 'text', text: '.' }]);
});
it('parseRich leaves an unmatched marker as text', () => {
  expect(parseRich('a ** b')).toEqual([{ kind: 'text', text: 'a ** b' }]);
});
it('sections are the agreed ones, in order', () => {
  expect(guide.map((s) => s.id)).toEqual(['join', 'sign-in', 'password', 'phone', 'home', 'plan', 'live', 'tab', 'help']);
});
it.each(['Saturday', 'saturday', 'December 26', 'december', 'Sat, Dec 26', 'Dec 26', '2026-12-26', '12/26', '26/12', 'the 26th', 'in May', 'May 3'])
  ('datesIn finds %s', (t) => { expect(datesIn(`see you ${t}!`)).not.toEqual([]); });
it.each(['you may need help', 'Decide later', 'the sun is out', '8 to 64 letters', '6-digit code', '30 minutes'])
  ('datesIn ignores %s', (t) => { expect(datesIn(t)).toEqual([]); });
// Everything the page renders: title, intro and sections.
const all = () => JSON.stringify({ guideTitle, guideIntro, guide });
it('says no date', () => { expect(datesIn(all())).toEqual([]); });
it('spoils nothing', () => {
  expect(all()).not.toMatch(/closing time|highlight reel|golden spike|spike|award|laurel|hall of fame|scoreboard|prize|ranking/i);
});
it('step 4 keeps the agreed wording', () => {
  const phone = guide.find((s) => s.id === 'phone')!;
  expect(phone.title).toBe('Add the app to your phone');
  expect(JSON.stringify(phone)).toContain("It's just an icon. You can remove it any time, like any other app.");
  expect(JSON.stringify(guide)).not.toMatch(/\binstall(ed)? the app\b|\bPWA\b/i);
});
it('every image exists', () => {
  for (const img of guide.flatMap((s) => [s, ...(s.subsections ?? [])]).flatMap((s) => s.images ?? []))
    expect(existsSync(new URL(`../../static${img.src}`, import.meta.url)), img.src).toBe(true);
});
it('app.html tells search engines to stay away', () => {
  expect(read('../../src/app.html')).toContain('<meta name="robots" content="noindex, nofollow"');
});

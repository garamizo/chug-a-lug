import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { datesIn, parseRich } from '../../src/lib/guideText';
import { guide, guideTitle, guideUi, wordsIn } from '../../src/lib/guide';
import { copy, labels } from '../../src/lib/labels';
import targets from '../../src/lib/guideTargets.json';
import { rectInside } from '../../scripts/guide-shots-lib.mjs';
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const shots = targets as Record<string, { width: number; height: number; targets: Record<string, { x: number; y: number; width: number; height: number }> }>;
const section = (id: string) => guide.find((s) => s.id === id)!;

it('parseRich splits bold and buttons', () => {
  expect(parseRich('Tap [[Continue]] then **wait**.')).toEqual([
    { kind: 'text', text: 'Tap ' }, { kind: 'button', text: 'Continue' },
    { kind: 'text', text: ' then ' }, { kind: 'bold', text: 'wait' }, { kind: 'text', text: '.' }]);
});
it('parseRich leaves an unmatched marker as text', () => {
  expect(parseRich('a ** b')).toEqual([{ kind: 'text', text: 'a ** b' }]);
});
it('sections are the agreed ones, in order, with their tags', () => {
  expect(guide.map((s) => s.id)).toEqual(['join', 'live', 'tab', 'plan', 'phone', 'password', 'help']);
  expect(guide.map((s) => s.tag)).toEqual(['first-time', 'on-the-day', 'on-the-day', 'optional', 'optional', 'optional', undefined]);
});
it.each(['Saturday', 'saturday', 'December 26', 'december', 'Sat, Dec 26', 'Dec 26', '2026-12-26', '12/26', '26/12', 'the 26th', 'in May', 'May 3'])
  ('datesIn finds %s', (t) => { expect(datesIn(`see you ${t}!`)).not.toEqual([]); });
it.each(['you may need help', 'Decide later', 'the sun is out', '8 to 64 letters', '6-digit code', '30 minutes'])
  ('datesIn ignores %s', (t) => { expect(datesIn(t)).toEqual([]); });
// Everything the page renders: title, its own words and the sections.
const all = () => JSON.stringify({ guideTitle, guideUi: { ...guideUi, stepOf: guideUi.stepOf(3, 7) }, guide });
it('says no date', () => { expect(datesIn(all())).toEqual([]); });
it('spoils nothing', () => {
  expect(all()).not.toMatch(/closing time|highlight reel|golden spike|spike|award|laurel|hall of fame|scoreboard|prize|ranking/i);
});
it('every step is one short line', () => {
  for (const s of guide) for (const step of s.steps ?? []) expect(wordsIn(step.text), step.text).toBeLessThanOrEqual(12);
});
it('the whole guide is under 600 words', () => {
  const texts = [guideTitle, guideUi.lead, ...guide.flatMap((s) => [s.title, s.lead ?? '', ...(s.steps ?? []).map((t) => t.text),
    ...(s.bullets ?? []), ...(s.lists ?? []).flatMap((l) => [l.title, ...l.items])])];
  expect(texts.reduce((n, t) => n + wordsIn(t), 0)).toBeLessThan(600);
});
it('wordsIn counts words, not markup', () => {
  expect(wordsIn('Tap [[Send reset link]] **now**.')).toBe(5);
  expect(wordsIn('')).toBe(0);
});
it('every step points at a shot and a target that exist', () => {
  for (const step of guide.flatMap((s) => s.steps ?? [])) {
    if (step.target) expect(step.shot, step.text).toBeTruthy();
    if (!step.shot) { expect(step.icon, step.text).toBeTruthy(); continue; }
    const shot = shots[step.shot];
    expect(shot, step.shot).toBeTruthy();
    expect(existsSync(new URL(`../../static/docs/${step.shot}.webp`, import.meta.url)), step.shot).toBe(true);
    if (step.target) {
      const r = shot.targets[step.target];
      expect(r, `${step.shot}/${step.target}`).toBeTruthy();
      expect(rectInside(r, shot.width, shot.height)).toBe(true);
    }
  }
});
it('every shot has alt text', () => {
  for (const shot of Object.keys(shots)) expect(guideUi.shotAlt[shot], shot).toBeTruthy();
});
it('adding the app keeps the agreed wording and the steps that matter', () => {
  const phone = JSON.stringify(section('phone'));
  expect(section('phone').title).toBe('Add the app to your phone');
  expect(phone).toContain("It's just an icon. You can remove it any time, like any other app.");
  expect(phone).toContain('then **Add**');
  expect(phone).toContain('from the new icon');
  expect(JSON.stringify(guide)).not.toMatch(/\binstall(ed)? the app\b|\bPWA\b/i);
});
it('help promises no sending it cannot do', () => {
  const help = JSON.stringify(section('help'));
  expect(help).not.toMatch(/send when/i);
  expect(help).toMatch(/try again/i);
});
it('a walkthrough topic is only its steps; the tips live under help', () => {
  // An open walkthrough fills the screen, so nothing may sit below Back and Next.
  for (const s of guide.filter((g) => g.steps)) expect(Object.keys(s).sort(), s.id).toEqual(['id', 'steps', 'tag', 'title']);
  const help = guide.find((s) => s.id === 'help')!.bullets!.join(' ');
  for (const tip of ['spam', copy.sendAgain, 'Open in browser', 'train card', 'saves by itself', '30 minutes'])
    expect(help, tip).toContain(tip);
  expect(help).not.toContain(copy.undoDrink);
});
it('a step the reader does on a screen shows that screen', () => {
  const cards = guide.flatMap((s) => (s.steps ?? []).filter((t) => !t.shot).map((t) => `${s.id}: ${t.text}`));
  expect(cards).toEqual([
    'join: Tap the **join link** the Conductor sent you.',
    'tab: Snap a photo. It counts once it sends.',
    `plan: Vote on any route: **${labels.like}** or **${labels.dislike}**.`,
    'plan: Or leave a comment at the bottom.',
    'password: Open the email and tap the link within 30 minutes.'
  ]);
  const at = (id: string) => guide.find((s) => s.id === id)!.steps!;
  expect(at('join').slice(5).map((t) => [t.shot, t.target])).toEqual([['code-mail', 'code'], ['join-code', 'code']]);
  expect(at('password').at(-1)).toMatchObject({ shot: 'reset', target: 'password' });
});
it('Log a drink is only about drinks', () => {
  expect(guide.find((s) => s.id === 'tab')!.steps!.map((t) => t.text).join(' ')).not.toContain(labels.broadcast);
});
it('planning ends on voting and commenting on routes', () => {
  const steps = guide.find((s) => s.id === 'plan')!.steps!;
  expect(steps.at(-1)!.text).toContain('comment');
  expect(steps.at(-2)!.text).toContain(labels.like);
  expect(steps.at(-2)!.text).toContain(labels.dislike);
  expect(JSON.stringify(steps)).not.toContain(copy.nogo);
});
it('stepOf counts from one', () => { expect(guideUi.stepOf(3, 7)).toBe('3 of 7'); });
it('app.html tells search engines to stay away', () => {
  expect(read('../../src/app.html')).toContain('<meta name="robots" content="noindex, nofollow"');
});

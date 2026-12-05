// The family guide at /docs: all of its prose and its own controls, in one place. This is the one
// stated exception to the rule that user-visible strings live in labels.ts (see CLAUDE.md); names of
// things in the app still come from labels/copy, so renaming one in the app renames it here.
// Specs: docs/superpowers/specs/2026-12-05-family-guide-design.md and 2026-12-05-guide-simplify-design.md.
// It is public: no date, and nothing about what happens when the train home arrives
// (tests/unit/guide.test.ts checks both). Readers are not technical: one short line per step.
import { authCopy, copy, labels } from './labels'; // relative, so Playwright specs can import it
import { parseRich } from './guideText';

export type GuideTag = 'first-time' | 'on-the-day' | 'optional';
/** One step: on a screenshot (`shot`, pointing at `target` when set) or, outside the app, a card with `icon`. */
export type GuideStep = { text: string; shot?: string; target?: string; icon?: string };
export type GuideSection = {
  id: string; title: string; tag?: GuideTag; steps?: GuideStep[];
  lead?: string; bullets?: string[]; lists?: { title: string; items: string[] }[]; trouble?: string;
};

const L = labels;

export const guideTitle = 'How Chug-a-Lug works';

export const guideUi = {
  lead: 'Our family crawl on the Metra, on your phone. Tap a topic.',
  tags: { 'first-time': 'First time', 'on-the-day': 'On the day', optional: 'Optional' } satisfies Record<GuideTag, string>,
  back: 'Back',
  next: 'Next',
  done: 'Done',
  stepOf: (n: number, m: number) => `${n} of ${m}`,
  trouble: 'Trouble?',
  shotAlt: {
    join: 'The Create an account screen: name, email address, password and Continue.',
    'sign-in': 'The Welcome back screen with Forgot password?',
    forgot: 'The Reset your password screen with Send reset link.',
    home: 'The home screen with Route Planner and Live.',
    planner: 'The Route Planner with a box to name a new route.',
    editor: 'A route being edited: start time, station, and green plus buttons along the line.',
    departure: 'A stop with its Departure box.',
    'add-stop': 'Add a stop: the best rated places near Naperville.',
    venue: 'A place with photos, hours and Add stop.',
    live: 'The Live screen: next train, stops, crew chat and the bottom bar.',
    tab: 'The Tab: Shot, Cocktail, Beer, NA and Food.'
  } as Record<string, string>
};

/** Words a reader sees in `s`, markup stripped. */
export const wordsIn = (s: string) =>
  parseRich(s).map((p) => p.text).join('').trim().split(/\s+/).filter(Boolean).length;

export const guide: GuideSection[] = [
  {
    id: 'join', title: 'Get on board', tag: 'first-time',
    steps: [
      { icon: '🔗', text: 'Tap the **join link** the Conductor sent you.' },
      { shot: 'join', target: 'name', text: 'Type your name.' },
      { shot: 'join', target: 'email', text: 'Type your email address.' },
      { shot: 'join', target: 'password', text: 'Make up a password, at least 8 letters.' },
      { shot: 'join', target: 'continue', text: `Tap [[${authCopy.continue}]].` },
      { icon: '✉️', text: 'Open your email. Find the **6-digit code**.' },
      { icon: '🔢', text: `Back in the app, type the code. Tap [[${copy.confirmCode}]].` }
    ],
    trouble: `No code? Check spam, or tap **${copy.sendAgain}** after a minute. Link opened inside WhatsApp or Facebook? Tap **⋮** or **…** and choose **Open in browser**.`
  },
  {
    id: 'live', title: `On the day: ${L.livePhase}`, tag: 'on-the-day',
    steps: [
      { shot: 'live', target: 'board', text: 'On the day, the app opens here: the next train.' },
      { shot: 'live', target: 'board', text: `**${L.firstWarning}** (orange): finish your drink. **${L.leaveNow}** (red): go!` },
      { shot: 'live', target: 'stops', text: 'Our stops today. The gold dot is where we are.' },
      { shot: 'live', target: 'chat', text: 'Crew chat. Type, or tap the camera for a photo.' },
      { shot: 'live', target: 'bar', text: `**${L.lockedItinerary}** shows the whole day. **${L.userRoster}** shows everyone.` }
    ],
    trouble: 'Lost? The train card says which station and what time. Or ask in the chat.'
  },
  {
    id: 'tab', title: 'Log a drink', tag: 'on-the-day',
    steps: [
      { shot: 'live', target: 'tab', text: `Tap **${L.drinkLog}** at the bottom.` },
      { shot: 'tab', target: 'buttons', text: "Tap what you're having." },
      { icon: '📷', text: 'Snap a photo. It counts once it sends.' },
      { icon: '📣', text: `A Conductor's **${L.broadcast}** stays on top until you tap [[${copy.gotIt}]].` }
    ],
    trouble: `Tapped the wrong one? Tap **${copy.undoDrink}** on the message that pops up.`
  },
  {
    id: 'plan', title: 'Plan a route', tag: 'optional',
    steps: [
      { shot: 'home', target: 'planner', text: `Just for fun. Tap **${L.planningPhase}**.` },
      { shot: 'planner', target: 'new-route', text: 'Name your route and tap the gold [[+]].' },
      { shot: 'editor', target: 'start', text: 'Set the start time and the station.' },
      { shot: 'editor', target: 'add', text: 'Tap a green **⊕** to add a stop there.' },
      { shot: 'add-stop', target: 'place', text: 'Tap a bar or restaurant to see it.' },
      { shot: 'venue', target: 'add', text: `Tap [[${copy.addThisStop}]].` },
      { shot: 'departure', target: 'departure', text: 'Pick the train we leave on.' },
      { icon: '🗳️', text: `When asked, vote **${copy.go}** or **${copy.nogo}** on the final route.` }
    ],
    trouble: 'It saves by itself. A warning means no train fits: pick another train.'
  },
  {
    id: 'phone', title: 'Add the app to your phone', tag: 'optional',
    lead: "It puts a Chug-a-Lug icon on your phone. It's just an icon. You can remove it any time, like any other app.",
    lists: [
      { title: 'iPhone (Safari)', items: [
        'Open **chugalug.app** in **Safari**.',
        'Tap **Share** (the square with an arrow).',
        'Tap **Add to Home Screen**, then **Add**.'
      ] },
      { title: 'Android (Chrome)', items: [
        'Open **chugalug.app** in **Chrome**.',
        'Tap **⋮** (top right).',
        'Tap **Add to Home screen** or **Install app**.'
      ] }
    ],
    bullets: ['Before the day, open it once **from the new icon**, with signal. Then it works where signal is spotty.']
  },
  {
    id: 'password', title: 'Forgot your password?', tag: 'optional',
    steps: [
      { shot: 'sign-in', target: 'forgot', text: `Tap **${copy.forgotPassword}**` },
      { shot: 'forgot', target: 'email', text: 'Type your email address.' },
      { shot: 'forgot', target: 'send', text: `Tap [[${copy.emailMeLink}]].` },
      { icon: '✉️', text: 'Open the email and tap the link within 30 minutes.' },
      { icon: '🔑', text: `Type a new password. Tap [[${copy.setPassword}]].` }
    ],
    trouble: 'No email? Check spam. Link expired? Start again.'
  },
  {
    id: 'help', title: "Something's not working?",
    bullets: [
      `**Signed out?** Go to **chugalug.app**, type your email and password, tap **${copy.signIn}**.`,
      "**No signal?** You still see the last plan. Messages, photos and drinks don't send: try again when you have signal.",
      '**"Timetable only"?** Times come from the Metra schedule. That\'s fine.',
      "**Join link doesn't work?** Ask the Conductor for a new one.",
      '**Page stuck or empty?** Close the app completely and open it again.',
      '**Still stuck?** Ask the Conductor.'
    ]
  }
];

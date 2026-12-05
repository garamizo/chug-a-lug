// The family guide at /docs: all of its prose, in one place. This is the one stated exception to the
// rule that user-visible strings live in labels.ts (see CLAUDE.md); names of things in the app still
// come from labels/copy, so renaming one in the app renames it here.
// Spec: docs/superpowers/specs/2026-12-05-family-guide-design.md. It is public: no date, and nothing
// about what happens when the train home arrives (tests/unit/guide.test.ts checks both).
import { authCopy, copy, labels } from './labels'; // relative, so Playwright specs can import it

export type GuideImage = { src: string; alt: string; wide?: boolean };
export type GuideSection = {
  id: string; title: string; intro?: string[]; steps?: string[]; bullets?: string[]; tips?: string[];
  legend?: string[]; images?: GuideImage[]; subsections?: GuideSection[];
};

const L = labels;

export const guideTitle = 'How Chug-a-Lug works';
export const guideIntro = 'Our family crawl on the Metra, all on your phone. You need your phone, your email address and the join link the Conductor sends you. The app is a website, chugalug.app: there is nothing to download from the app store.';

export const guide: GuideSection[] = [
  {
    id: 'join', title: 'Get on board (first time only)',
    steps: [
      'Tap the **join link** the Conductor sent you.',
      'Type **your name**, the one the family knows you by.',
      'Type **your email address**.',
      `Make up a **password** (at least 8 letters or numbers). Tap [[${copy.showPassword}]] to check what you typed.`,
      `Tap [[${authCopy.continue}]].`,
      'Open your email. You get a message with a **6-digit code**.',
      `Go back to the app, type the code and tap [[${copy.confirmCode}]]. That's it, you're in!`
    ],
    tips: [
      `**No code?** Check your spam or junk folder. After a minute you can tap [[${copy.sendAgain}]].`,
      '**Link opened inside a chat app?** (WhatsApp, Messenger, Facebook…) If the page asks for the join link, tap the **⋮** or **…** menu, choose **Open in browser** (Safari or Chrome) and try again.',
      `**Questions while you sign up?** Tap **How it works** on the join page. This guide opens in a new tab, and what you typed stays put.`
    ],
    images: [{ src: '/docs/join.webp', alt: 'The Create an account screen: name, email address and password, then Continue.' }]
  },
  {
    id: 'sign-in', title: 'Sign in later',
    steps: [
      'Go to **chugalug.app**.',
      'Type your **email** and **password**.',
      `Tap [[${copy.signIn}]]. Your phone remembers you, so you usually only do this once.`
    ],
    images: [{ src: '/docs/sign-in.webp', alt: 'The Welcome back screen with email, password and Sign in.' }]
  },
  {
    id: 'password', title: 'Forgot your password?',
    steps: [
      `On the sign-in screen, tap **${copy.forgotPassword}**`,
      `Type your email and tap [[${copy.emailMeLink}]].`,
      'Open the email and tap the link. **It only works for 30 minutes.**',
      `Type a new password and tap [[${copy.setPassword}]].`,
      'Sign in with your new password.'
    ],
    tips: ['**No email?** Check spam. If the link says it expired, start again from the first step.'],
    images: [{ src: '/docs/forgot.webp', alt: 'The Reset your password screen with Send reset link.' }]
  },
  {
    id: 'phone', title: 'Add the app to your phone',
    intro: [
      "Optional. It puts a Chug-a-Lug icon on your phone so it opens like any other app. It's just an icon. You can remove it any time, like any other app.",
      "The app keeps working where signal is spotty, once you've opened it with signal. On iPhone the icon keeps its own copy, so open it once from the icon, with signal, before the day."
    ],
    subsections: [
      { id: 'phone-iphone', title: 'iPhone (Safari)', steps: [
        'Open **chugalug.app** in **Safari**.',
        'Tap the **Share** button (the square with an arrow pointing up).',
        'Tap **Add to Home Screen**, then **Add**.'
      ] },
      { id: 'phone-android', title: 'Android (Chrome)', steps: [
        'Open **chugalug.app** in **Chrome**.',
        'Tap the **⋮** menu (top right).',
        'Tap **Add to Home screen** or **Install app**.'
      ] }
    ]
  },
  {
    id: 'home', title: 'The home screen',
    intro: ['The **gold ticket** shows our route for the day and how long until we ride.'],
    bullets: [
      `**${L.planningPhase}**: look at route ideas and make your own.`,
      `**${L.livePhase}**: what we use on the day of the crawl. Until then it just says See you.`,
      'Tap the train logo at the top to come back here any time. The **☰** button opens the menu, where **Guide** brings you back to this page.'
    ],
    images: [{ src: '/docs/home.webp', alt: 'The home screen: the gold ticket, then Route Planner and Live.' }]
  },
  {
    id: 'plan', title: 'Plan a route (optional, for fun!)',
    intro: [`Anyone can suggest a route. The Conductor picks the final one, called **The Favorite Route**.`],
    steps: [
      `On the home screen, tap **${L.planningPhase}**.`,
      `Type a name in **${copy.newRoutePlaceholder}** and tap the gold [[+]].`,
      `Set the start time and the station where we **${copy.boardAt}** (normally Aurora).`
    ],
    bullets: [
      'To change your route later, tap the **pencil** next to it.',
      'Tap any route to see it.',
      `Tap **${L.like}** if you like it, or **${L.dislike}** if not, and leave a comment at the bottom.`,
      'Like a route but want to change something? Tap the **copy** button (two squares) to make your own version.'
    ],
    images: [{ src: '/docs/planner.webp', alt: 'The Route Planner: a box to name a new route and the list of routes.' }],
    subsections: [
      {
        id: 'plan-stops', title: 'Add stops',
        intro: ['Your route is drawn along the train line, with Aurora at the top and Union Station (Chicago) at the bottom.'],
        steps: [
          'Pick a direction at the top: **Aurora → Chicago** for stops on the way in, **Chicago → Aurora** for stops on the way home.',
          'Tap the green **⊕** next to a station.',
          'You see the best bars and restaurants near that station. Tap one to see photos and hours.',
          `Tap [[${copy.addThisStop}]].`
        ],
        tips: ['The app fills in the trains and walking times for you. Changes save by themselves: there is no Save button.'],
        images: [
          { src: '/docs/editor.webp', alt: 'A route being edited: start time, Board at, and green plus buttons along the train line.' },
          { src: '/docs/add-stop.webp', alt: 'Add a stop: the best rated places near Naperville.' },
          { src: '/docs/venue.webp', alt: 'A place with photos, hours and the Add stop button.' }
        ]
      },
      {
        id: 'plan-stay', title: 'How long to stay',
        intro: [
          `Each stop has a **${copy.departure}** box. Tap it and choose which train we leave on. It also shows how long we stay there (the **${L.dwell.toLowerCase()}**).`,
          'The green line underneath shows the train we take next.'
        ],
        tips: ['**A warning appears?** No train works there. Pick a different departure, change the start time, or move the stop.'],
        bullets: [
          `**Vote on the final route:** when the Conductor opens the vote (the **${L.approvalVote}**), open the route and vote **${copy.go}** or **${copy.nogo}**.`,
          'Planning closes on the day of the crawl. From then on, only the Conductor changes the plan.'
        ],
        images: [{ src: '/docs/departure.webp', alt: 'A stop card with its Departure box: which train we leave on and how long we stay.', wide: true }]
      }
    ]
  },
  {
    id: 'live', title: `On the day: ${L.livePhase}`,
    intro: [`On the day of the crawl, open the app and it goes straight to **${L.livePhase}**. It tells everyone where we are, where we go next and **when to leave to catch the train**.`],
    legend: [
      `**The next train.** Where it leaves from, when, and how long until we need to walk out ("Leave in 21 min"). When it turns **orange**, that's **${L.firstWarning}**: finish your drink! When it turns **red**, that's **${L.leaveNow}**: time to go!`,
      '**Our stops for the day.** The gold dot is where we are now. Tap a stop to see its hours, call it, or get walking directions.',
      '**Crew chat.** Type a message and tap send, or tap the **camera** to share a photo or video.',
      `**${L.drinkLog}.** Log what you're drinking or eating (next section).`,
      `**The bottom bar.** **${L.livePhase}** is this screen, **${L.lockedItinerary}** is the whole day's plan, and **${L.userRoster}** shows everyone's ${L.drinkLog}.`
    ],
    images: [{ src: '/docs/live.webp', alt: 'The Live screen with five numbered parts: next train, stops, crew chat, Tab and the bottom bar.' }]
  },
  {
    id: 'tab', title: `The ${L.drinkLog}`,
    steps: [
      `Tap **${L.drinkLog}** at the bottom of the screen.`,
      `Tap what you're having: **Shot**, **Cocktail**, **Beer**, **NA** (no alcohol) or **Food**.`,
      'The camera opens. **Snap a photo** of it.',
      'It counts once the photo has sent.'
    ],
    bullets: [
      `Tapped the wrong one? Tap **${copy.undoDrink}** on the message that pops up.`,
      'Tap the **✕** to close it.',
      `**Messages from the Conductor:** if plans change (a bar is closed, we stay longer…), the Conductor sends a **${L.broadcast}**. It stays at the top of your screen until you tap [[${copy.gotIt}]].`
    ],
    images: [{ src: '/docs/tab.webp', alt: 'The Tab: Shot, Cocktail, Beer, NA and Food buttons.', wide: true }],
    subsections: [
      { id: 'tab-signal', title: 'Bad signal?', bullets: [
        'Open the app at least once **before** we leave home, so your phone keeps a copy of the plan.',
        'With no signal, you still see the last plan it saved.',
        "Messages, photos and drinks don't send without signal. Try again when you have a bar or two.",
        '"Timetable only" on the train card just means live train updates are not in yet, so the times come from the Metra schedule.'
      ] }
    ]
  },
  {
    id: 'help', title: 'Quick help',
    bullets: [
      `**I never got the 6-digit code.** Check spam or junk. Wait a minute, then tap **${copy.sendAgain}**. Make sure the email address is spelled right.`,
      "**The join link says it doesn't work.** Links run out after a while. Ask the Conductor for a new one.",
      `**I forgot my password.** Tap **${copy.forgotPassword}** on the sign-in screen.`,
      '**The page looks stuck or empty.** Close the app (or browser tab) completely and open **chugalug.app** again.',
      `**I'm lost!** Look at the train card on **${L.livePhase}**: it says which station and what time. Or post in the crew chat. Somebody will come find you.`,
      '**Still stuck?** Ask the Conductor.'
    ]
  }
];

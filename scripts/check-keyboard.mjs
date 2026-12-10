// `pnpm check:keyboard`: does a box being typed in stay above the keyboard? (the owner,
// 2026-12-04: "add appropriate tests so we never have the keyboard popping up and covering the
// text box").
//
// A browser on this computer has no phone keyboard, so the app is told it is up the way a phone
// tells it (keyboard-room.ts in the Home Screen app, native-shell.ts in the store app), and the
// keyboard's place is measured: each case in src/test/keyboard-check/main.tsx, in both apps, has
// its box, and a message box's Send, above the keyboard and below the top of the screen.
//
// keyboard-cover.test.ts makes sure every sheet and screen held to the screen uses one of the
// two classes tried here. What this cannot copy is the iPhone's own keyboard: try a change on a
// phone too.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
/** A phone, where the sheets are at the bottom, and an iPad, where some are panels. */
const SCREENS = [
  { name: 'a phone', width: 375, height: 812, keyboard: 336 },
  { name: 'an iPad', width: 820, height: 1180, keyboard: 400 },
];

/** What is typed into, in each case; `send` is the button that goes with it. */
const CASES = [
  { name: 'share', box: '#share-post-search' },
  {
    name: 'share',
    pick: 'input[type="checkbox"][value="member:m-ben"]',
    box: '#share-post-line',
    send: 'button[type="submit"]',
  },
  { name: 'report', box: 'textarea' },
  { name: 'screen', box: 'input' },
  { name: 'frame', box: 'textarea' },
  {
    name: 'composer',
    fill: 'textarea',
    open: 'button[aria-label="Write full screen"]',
    box: 'textarea',
    send: 'button[aria-label="Send this message"]',
  },
  {
    name: 'thread',
    fill: 'textarea',
    box: 'textarea',
    send: 'button[aria-label="Send this message"]',
  },
];

const server = await createServer({ configFile: path.join(here, 'keyboard-check.config.ts') });
await server.listen();
const origin = server.resolvedUrls?.local[0]?.replace(/\/$/, '');
const browser = await chromium.launch();
const failures = [];

try {
  for (const [screen, mode, test] of SCREENS.flatMap((s) =>
    ['installed', 'native'].flatMap((m) => CASES.map((c) => [s, m, c])),
  )) {
    const TOP = screen.height - screen.keyboard;
    const page = await browser.newPage({
      viewport: { width: screen.width, height: screen.height },
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/src/test/keyboard-check/index.html?case=${test.name}&mode=${mode}`);
    await page.locator(test.box).first().waitFor();
    if (test.pick) await page.locator(test.pick).check();
    if (test.fill) await page.locator(test.fill).fill(Array(40).fill('A long message.').join('\n'));
    if (test.open) await page.locator(test.open).click();
    await page.locator(test.box).first().focus();
    // The keyboard comes up: what the app sets when a phone says so.
    await page.evaluate(
      ({ keyboard, top }) => {
        const root = document.documentElement;
        root.style.setProperty('--keyboard-height', `${keyboard}px`);
        root.style.setProperty('--keyboard-top', `${top}px`);
        root.dataset.keyboard = '';
      },
      { keyboard: screen.keyboard, top: TOP },
    );
    await page.waitForTimeout(150);
    const label = `${test.name}${test.pick ? ' (chosen, typing)' : ''} on ${screen.name} in the ${mode} app`;
    for (const [what, selector] of [
      ['the box', test.box],
      ['its Send', test.send],
    ]) {
      if (!selector) continue;
      const box = await page.locator(selector).first().boundingBox();
      if (!box) failures.push(`${label}: ${what} is not on screen`);
      else if (box.y + box.height > TOP + 0.5 || box.y < 0)
        failures.push(
          `${label}: ${what} is at ${Math.round(box.y)}–${Math.round(box.y + box.height)}, the keyboard starts at ${TOP}`,
        );
    }
    for (const error of errors) failures.push(`${label}: ${error}`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}

if (failures.length > 0) {
  console.error(`Under the keyboard:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(`Above the keyboard: ${CASES.length} boxes, on a phone and an iPad, in both apps.`);

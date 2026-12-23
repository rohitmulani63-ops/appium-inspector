// Fork-only check, never part of the PR: clicks and types through the Commands tab in a real Chrome.
import {mkdirSync} from 'node:fs';

import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:5199/ci-commands.html';
const OUT = process.env.SHOTS;
mkdirSync(OUT, {recursive: true});

const browser = await puppeteer.launch({executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox']});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];

function helpers(page) {
  const text = () => page.evaluate(() => document.body.innerText);
  return {
    text,
    crashed: async () => (await text()).includes('Unexpected Error'),
    calls: () => page.evaluate(() => window.calls.length),
    button: async (label) => {
      const handle = await page.evaluateHandle(
        (l) => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === l) ?? null,
        label,
      );
      if (!handle.asElement()) throw new Error(`no button ${label}`);
      return handle.asElement();
    },
    // A real mouse click at the position of the button, whatever is in front of it
    mouse: async function (label) {
      const box = await (await this.button(label)).boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await sleep(500);
    },
    enter: async function (label) {
      await (await this.button(label)).focus();
      await page.keyboard.press('Enter');
      await sleep(500);
    },
    closeWindow: async () => {
      const handles = await page.$$('.ant-modal-close');
      let clicked = false;
      for (const handle of handles) {
        if (await handle.isVisible()) {
          await handle.click();
          clicked = true;
        }
      }
      if (!clicked) throw new Error('no window to close');
      await sleep(600);
    },
    finish: async (index, value) => {
      await page.evaluate((i, v) => window.calls[i].resolve(v), index, value);
      await sleep(600);
    },
    fail: async (index) => {
      await page.evaluate((i) => window.failCall(i), index);
      await sleep(600);
    },
    windowOpen: (title) =>
      page.evaluate(
        (t) => [...document.querySelectorAll('.ant-modal-title')].some((e) => e.checkVisibility() && e.innerText.includes(t)),
        title,
      ),
    spinning: () => page.evaluate(() => document.querySelector('.ant-spin-spinning .ant-spin-container') !== null),
    shot: (name) => page.screenshot({path: `${OUT}/${name}.png`}),
  };
}

async function scenario(name, body, query = '') {
  const page = await browser.newPage();
  await page.setViewport({width: 900, height: 700});
  const problems = [];
  const check = (what, actual, expected) => {
    if (actual !== expected) problems.push(`${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  };
  try {
    await page.evaluateOnNewDocument(() => {
      window.unhandled = [];
      window.addEventListener('unhandledrejection', (e) => window.unhandled.push(e.reason?.message));
    });
    await page.goto(BASE + query, {waitUntil: 'networkidle0'});
    await page.waitForFunction(() => document.querySelectorAll('button').length > 3, {timeout: 60000});
    await body(helpers(page), check, page);
  } catch (e) {
    problems.push(`stopped: ${e.message.split('\n')[0]}`);
  }
  results.push([name, problems]);
  console.log(`${problems.length ? 'FAIL' : 'PASS'} | ${name}${problems.length ? ` | ${problems.join(' ; ')}` : ''}`);
  await page.close();
}

const title = (name) => `Result for: '${name}'`;
const openFirst = async (h, page) => {
  await h.mouse('mobile: first');
  const input = await page.waitForSelector('.ant-modal input', {visible: true});
  await input.type('typed text');
};

await scenario('control: the result is shown when the window stays open', async (h, check, page) => {
  await openFirst(h, page);
  await h.mouse('Execute Command');
  await h.finish(0, 'first value');
  check('crash', await h.crashed(), false);
  check(
    'arguments',
    await page.evaluate(() => JSON.stringify(window.calls[0].call)),
    '{"methodName":"executeScript","args":["mobile: first",[{"value":"typed text"}]],"skipRefresh":true}',
  );
  check('shown value', (await h.text()).includes('first value'), true);
  check('result window', await h.windowOpen(title('mobile: first')), true);
  await h.mouse('OK');
  check('result window after OK', await h.windowOpen('Result for'), false);
  await h.mouse('mobile: instant');
  check('next command starts', await h.calls(), 2);
});

await scenario('window closed before the result arrives', async (h, check, page) => {
  await openFirst(h, page);
  await h.mouse('Execute Command');
  await h.closeWindow();
  check('parameters window closed while running', await h.windowOpen('Enter Parameters'), false);
  await h.shot('running');
  await h.finish(0, 'late value');
  check('crash', await h.crashed(), false);
  check('result window with the right name', await h.windowOpen(title('mobile: first')), true);
  await h.closeWindow();
  check('result window closed', await h.windowOpen('Result for'), false);
  await h.mouse('mobile: instant');
  check('next command starts', await h.calls(), 2);
});

await scenario('Escape closes the parameters window while a command runs', async (h, check, page) => {
  await openFirst(h, page);
  await h.mouse('Execute Command');
  await page.keyboard.press('Escape');
  await sleep(600);
  check('parameters window', await h.windowOpen('Enter Parameters'), false);
  await h.finish(0, 'late value');
  check('crash', await h.crashed(), false);
  check('result window with the right name', await h.windowOpen(title('mobile: first')), true);
  check('shown value', (await h.text()).includes('late value'), true);
});

await scenario('mouse: no second command while one runs', async (h, check) => {
  await h.mouse('mobile: instant');
  await h.mouse('mobile: second');
  check('parameters window of the second command', await h.windowOpen('Enter Parameters'), false);
  await h.mouse('mobile: instant');
  check('calls', await h.calls(), 1);
  await h.finish(0, 'value');
  check('result name', await h.windowOpen(title('mobile: instant')), true);
});

await scenario('keyboard: no second command while one runs', async (h, check) => {
  await h.enter('mobile: instant');
  await h.enter('mobile: instant');
  await h.enter('mobile: second');
  check('parameters window of the second command', await h.windowOpen('Enter Parameters'), false);
  check('calls', await h.calls(), 1);
  await h.finish(0, 'value');
  check('result name', await h.windowOpen(title('mobile: instant')), true);
});

await scenario('keyboard: a burst of Enter presses starts one command', async (h, check, page) => {
  await (await h.button('mobile: instant')).focus();
  await Promise.all(Array.from({length: 10}, () => page.keyboard.press('Enter')));
  await sleep(500);
  check('calls', await h.calls(), 1);
});

await scenario('keyboard: a burst of Enter presses on Execute Command starts one command', async (h, check, page) => {
  await openFirst(h, page);
  await (await h.button('Execute Command')).focus();
  await Promise.all(Array.from({length: 10}, () => page.keyboard.press('Enter')));
  await sleep(500);
  check('calls', await h.calls(), 1);
});

await scenario('Execute Command runs only once, by mouse and by keyboard', async (h, check, page) => {
  await openFirst(h, page);
  const button = await h.button('Execute Command');
  const box = await button.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {count: 2, delay: 5});
  await sleep(300);
  await button.focus();
  await page.keyboard.press('Enter');
  await sleep(300);
  check('calls', await h.calls(), 1);
  await h.shot('window-while-running');
});

await scenario('a failed command ends the spinner and keeps the typed text', async (h, check, page) => {
  await openFirst(h, page);
  await h.mouse('Execute Command');
  await h.fail(0);
  console.log('UNHANDLED after one failed command:', JSON.stringify(await page.evaluate(() => window.unhandled)));
  check('crash', await h.crashed(), false);
  check('spinner', await h.spinning(), false);
  check('window still open', await h.windowOpen('Enter Parameters'), true);
  check('typed text', await page.$eval('.ant-modal input', (e) => e.value), 'typed text');
  await h.mouse('Execute Command');
  check('second try', await h.calls(), 2);
  await h.finish(1, 'value');
  check('result window', await h.windowOpen(title('mobile: first')), true);
});

await scenario('a command that returns undefined opens no window and ends the spinner', async (h, check, page) => {
  await h.mouse('mobile: instant');
  await page.evaluate(() => window.calls[0].resolve(undefined));
  await sleep(500);
  check('result window', await h.windowOpen('Result for'), false);
  check('spinner', await h.spinning(), false);
  await h.mouse('mobile: instant');
  check('next command starts', await h.calls(), 2);
});

await scenario('null is still shown as a result', async (h, check, page) => {
  await h.mouse('mobile: instant');
  await page.evaluate(() => window.calls[0].resolve(null));
  await sleep(500);
  check('result window', await h.windowOpen(title('mobile: instant')), true);
});

await scenario('session gone while a command runs', async (h, check, page) => {
  await h.mouse('mobile: instant');
  await page.evaluate(() => window.unmountTab());
  await h.finish(0, 'value');
  check('crash', await h.crashed(), false);
});

await scenario('static list: spinner covers it, one command at a time', async (h, check) => {
  await h.mouse('getSettings');
  check('spinner', await h.spinning(), true);
  await h.shot('static-running');
  await h.mouse('updateSettings');
  check('parameters window', await h.windowOpen('Enter Parameters'), false);
  await h.finish(0, {a: 1});
  check('result name', await h.windowOpen(title('getSettings')), true);
}, '?static');

// Layout numbers and pictures, to compare the two versions
for (const [name, query] of [['dynamic', ''], ['static', '?static']]) {
  const page = await browser.newPage();
  await page.setViewport({width: 900, height: 700});
  await page.goto(BASE + query, {waitUntil: 'networkidle0'});
  await page.waitForFunction(() => document.querySelectorAll('button').length > 3, {timeout: 60000});
  await sleep(500);
  const layout = await page.evaluate(() => {
    const rect = (e) => {
      const r = e.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(',');
    };
    const grid = document.querySelector('[class*="methodMapGrid"]');
    return {
      buttons: [...document.querySelectorAll('button')].slice(0, 12).map(rect),
      card: rect(document.querySelector('.ant-card')),
      grid: grid && [rect(grid), grid.scrollHeight, grid.clientHeight],
      page: [document.documentElement.scrollHeight, document.documentElement.scrollWidth],
    };
  });
  console.log(`LAYOUT ${name} ${JSON.stringify(layout)}`);
  await page.screenshot({path: `${OUT}/idle-${name}.png`});
  await page.close();
}

await browser.close();
const failed = results.filter(([, p]) => p.length).length;
console.log(`scenarios failed: ${failed} of ${results.length}`);
process.exit(failed ? 1 : 0);

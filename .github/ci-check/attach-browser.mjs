// Fork-only check, never part of the PR: attaches the real Inspector page in Chrome to a session that is
// already running on a real Appium server with the fake driver. Session discovery is not enabled there.
import {mkdirSync} from 'node:fs';

import puppeteer from 'puppeteer-core';

const OUT = process.env.SHOTS;
const EXPECT_FAIL = JSON.parse(process.env.EXPECT_FAIL);
const SERVER = 'http://127.0.0.1:4723';
const PAGE = 'http://127.0.0.1:5199/';
mkdirSync(OUT, {recursive: true});

const failed = [];
const check = (name, ok, details = '') => {
  if (!ok) failed.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${details && ` | ${details}`}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startSession() {
  const res = await fetch(`${SERVER}/session`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      capabilities: {
        alwaysMatch: {
          platformName: 'Fake',
          'appium:automationName': 'Fake',
          'appium:deviceName': 'Fake',
          'appium:app': process.env.FAKE_APP,
          'appium:newCommandTimeout': 600,
        },
        firstMatch: [{}],
      },
    }),
  });
  const {value} = await res.json();
  if (!value?.sessionId) throw new Error(`no session, status ${res.status}`);
  return value.sessionId;
}

const serverStatus = async (path) => (await fetch(`${SERVER}${path}`)).status;

const browser = await puppeteer.launch({executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox']});

// Opens the page, does the given steps, and reports how it ended and which session details were asked for
async function attach(name, id, {link}) {
  const page = await browser.newPage();
  await page.setViewport({width: 1500, height: 950});
  const asked = [];
  page.on('response', (res) => {
    const path = res.url().startsWith(SERVER) ? res.url().slice(SERVER.length) : '';
    if (res.request().method() === 'GET' && [`/session/${id}`, `/session/${id}/appium/capabilities`].includes(path)) {
      asked.push(`${path.replace(id, 'ID')} ${res.status()}`);
    }
  });
  const state = {
    serverType: 'remote',
    server: {remote: {hostname: '127.0.0.1', port: 4723, path: '/', ssl: false}},
    ...(link && {attachSessId: id}),
  };
  await page.goto(`${PAGE}?state=${encodeURIComponent(JSON.stringify(state))}${link ? '&autoStart=1' : ''}`, {
    waitUntil: 'domcontentloaded',
  });
  if (!link) {
    const clickText = async (selector) => {
      const handle = await page.waitForFunction(
        (s) =>
          [...document.querySelectorAll(s)].find(
            (e) => e.checkVisibility({visibilityProperty: true}) && e.innerText.trim() === 'Attach to Session',
          ),
        {timeout: 20000},
        selector,
      );
      await handle.asElement().click();
    };
    await sleep(1500);
    await clickText('.ant-tabs-tab');
    const input = await page.waitForSelector('input[placeholder*="ession ID"]', {visible: true, timeout: 20000});
    await input.type(id);
    await clickText('button');
  }
  const end = await page.waitForFunction(
    () => {
      if (document.querySelector('#screenshot')) return 'attached';
      return document.body.innerText.includes('Could not confirm that session') ? 'refused' : false;
    },
    {timeout: 40000},
  );
  const result = await end.jsonValue();
  await sleep(1500);
  await page.screenshot({path: `${OUT}/${name}.png`});
  await page.close();
  return {result, asked: asked.join(', '), details: `${result}; asked: ${asked.join(', ') || 'nothing'}`};
}

let step = 'start';
try {
  step = 'typed ID';
  const first = await startSession();
  console.log(`session list without discovery answers ${await serverStatus('/appium/sessions')}`);
  const typed = await attach('typed', first, {link: false});
  check('typed ID attaches', typed.result === 'attached', typed.details);
  check('typed ID asks the expected endpoints', typed.asked === process.env.EXPECT_ASKED);

  step = 'link';
  const second = await startSession();
  const link = await attach('link', second, {link: true});
  check('link with autoStart attaches', link.result === 'attached', link.details);
  check('link asks the expected endpoints', link.asked === process.env.EXPECT_ASKED);

  step = 'unknown ID';
  const unknown = await attach('unknown', '00000000-0000-4000-8000-000000000000', {link: false});
  check('unknown ID is refused with the usual message', unknown.result === 'refused', unknown.details);
} catch (e) {
  check(`stopped at: ${step}`, false, e.message.split('\n')[0]);
}
console.log(`${await browser.version()}, ${failed.length} failed`);
await browser.close();
const asExpected = JSON.stringify(failed.sort()) === JSON.stringify(EXPECT_FAIL.sort());
console.log(asExpected ? 'as expected' : `NOT as expected, wanted: ${JSON.stringify(EXPECT_FAIL)}`);
process.exit(asExpected ? 0 : 1);

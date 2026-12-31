// Fork-only check, never part of the PR: uses the real Inspector page in Chrome with a real Appium server and
// the fake driver, and holds back single "find element" requests, as a slow device would.
import {mkdirSync} from 'node:fs';

import puppeteer from 'puppeteer-core';

const OUT = process.env.SHOTS;
const EXPECT_FAIL = JSON.parse(process.env.EXPECT_FAIL);
const SERVER = 'http://127.0.0.1:4723';
const PAGE = 'http://127.0.0.1:5199/';
const MESSAGE = 'Interactions for this element may not be available';
mkdirSync(OUT, {recursive: true});

const failed = [];
const check = (name, ok, details = '') => {
  if (!ok) failed.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${details && ` | ${details}`}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, test, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await test();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`timed out: ${what}`);
}

async function post(path, body) {
  const res = await fetch(`${SERVER}${path}`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(body),
  });
  return (await res.json()).value;
}

const {sessionId} = await post('/session', {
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
});
if (!sessionId) throw new Error('no session');

const browser = await puppeteer.launch({executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox']});
const page = await browser.newPage();
await page.setViewport({width: 1500, height: 950});

// Requests for the elements named in `rules` are held until released, or answered with "no such element"
const finds = [];
const clicks = [];
let rules = {};
await page.setRequestInterception(true);
page.on('request', async (req) => {
  const path = req.url().startsWith(SERVER) ? req.url().slice(SERVER.length) : '';
  if (req.method() === 'POST' && /\/element\/[^/]+\/click$/.test(path)) clicks.push(path.split('/').at(-2));
  if (req.method() !== 'POST' || path !== `/session/${sessionId}/element`) return req.continue();
  const {using, value} = JSON.parse(req.postData());
  // The input field is looked up by its id "input" and by its name "TypeMe"
  const names = {input: ['input', 'TypeMe'], lv: ['lv'], wv: ['wv']};
  const name = Object.keys(names).find((key) => names[key].some((v) => value === v || value.includes(`"${v}"`))) ?? value;
  const find = {name, using, value, done: false};
  finds.push(find);
  const rule = rules[name];
  if (rule?.missing) {
    find.done = true;
    return req.respond({
      status: 404,
      headers: {'access-control-allow-origin': '*'},
      contentType: 'application/json',
      body: JSON.stringify({value: {error: 'no such element', message: 'not there', stacktrace: ''}}),
    });
  }
  if (rule?.held) await rule.held;
  await req.continue();
});
page.on('requestfinished', (req) => {
  if (!req.url().endsWith(`/session/${sessionId}/element`) || req.method() !== 'POST') return;
  const {value} = JSON.parse(req.postData());
  const find = finds.find((f) => !f.done && f.value === value);
  if (find) find.done = true;
});
const hold = () => {
  const {promise, resolve} = Promise.withResolvers();
  return {held: promise, release: resolve};
};
const asked = (name) => finds.filter((f) => f.name === name);

const state = {
  serverType: 'remote',
  server: {remote: {hostname: '127.0.0.1', port: 4723, path: '/', ssl: false}},
  attachSessId: sessionId,
};
await page.goto(`${PAGE}?state=${encodeURIComponent(JSON.stringify(state))}&autoStart=1`, {
  waitUntil: 'domcontentloaded',
});

async function select(tag) {
  const handle = await page.waitForFunction(
    (t) => [...document.querySelectorAll('.ant-tree-node-content-wrapper')].find((e) => e.innerText.includes(`<${t}`)),
    {timeout: 20000},
    tag,
  );
  await handle.asElement().click();
}
const panel = () =>
  page.evaluate((message) => {
    const row = [...document.querySelectorAll('tr')].find((r) => r.cells[0]?.innerText.trim() === 'elementId');
    return {
      message: document.body.innerText.includes(message),
      searching: Boolean(row?.querySelector('.ant-spin')),
      id: row?.cells[1]?.innerText.trim() ?? '',
    };
  }, MESSAGE);
const shown = (p) => `message ${p.message ? 'shown' : 'not shown'}, ${p.searching ? 'still searching' : `ID "${p.id}"`}`;
const idOf = async (id) => {
  const el = await post(`/session/${sessionId}/element`, {using: 'id', value: id});
  return Object.values(el)[0];
};
const shot = (name) => page.screenshot({path: `${OUT}/${name}.png`});

let step = 'start';
try {
  await page.waitForSelector('#screenshot', {timeout: 40000});
  await sleep(1500);

  step = 'one element';
  await select('MockWebView');
  const single = await until('the ID of the web view', async () => ((p) => (p.id ? p : null))(await panel()));
  check('one selected element is found', !single.message, shown(single));
  console.log(`requests so far: ${finds.map((f) => `${f.using}=${f.value}`).join(' ; ')}`);

  step = 'second element while the first is looked up';
  const first = hold();
  const second = hold();
  rules = {input: first, lv: second};
  await select('MockInputField');
  await until('the lookup of the first element', () => asked('input').length);
  await select('MockListView');
  first.release();
  await until('the lookup of the second element', () => asked('lv').length);
  await sleep(1000);
  const during = await panel();
  await shot('during');
  const firstCount = asked('input').length;
  check('the first lookup stops', firstCount === 1, asked('input').map((f) => f.using).join(', '));
  check('no message while the second element is looked up', !during.message && during.searching, shown(during));
  second.release();
  await until('the second lookup', () => asked('lv')[0].done);
  await sleep(1000);
  const after = await panel();
  await shot('after');
  const wanted = await idOf('lv');
  check('the second element is found', after.id === wanted, `${shown(after)}, server says "${wanted}"`);
  check('no message after the second element is found', !after.message, shown(after));

  step = 'tap the second element';
  await page.click('#btnTapElement');
  await until('the tap', () => clicks.length);
  check('Tap goes to the second element', clicks.length === 1 && clicks[0] === wanted, clicks.join(', '));
  await sleep(2500);

  step = 'back to the first element';
  finds.length = 0;
  const again = hold();
  rules = {input: again};
  await select('MockInputField');
  await until('the lookup', () => asked('input').length);
  await select('MockListView');
  await select('MockInputField');
  again.release();
  await sleep(2500);
  const back = await panel();
  const wantedBack = await idOf('input');
  check('first, second, first: ends with the first', back.id === wantedBack && !back.message, shown(back));

  step = 'missing element';
  rules = {lv: {missing: true}};
  await select('MockListView');
  const missing = await until('the message', async () => ((p) => (p.message ? p : null))(await panel()));
  await shot('missing');
  check('an element that is not there still gets the message', !missing.id, shown(missing));

  step = 'after the missing element';
  rules = {};
  await select('MockWebView');
  await sleep(2500);
  const last = await panel();
  check('the next element is clean again', Boolean(last.id) && !last.message, shown(last));
} catch (e) {
  await shot('stopped');
  check(`stopped at: ${step}`, false, e.message.split('\n')[0]);
}
console.log(`${await browser.version()}, ${failed.length} failed`);
await browser.close();
const asExpected = JSON.stringify(failed.sort()) === JSON.stringify(EXPECT_FAIL.sort());
console.log(asExpected ? 'as expected' : `NOT as expected, wanted: ${JSON.stringify(EXPECT_FAIL)}`);
process.exit(asExpected ? 0 : 1);

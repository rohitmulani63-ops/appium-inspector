// Fork-only check, never part of the PR: uses the gesture editor of the real Inspector page in Chrome,
// connected to a real Appium server with the fake driver.
import {mkdirSync} from 'node:fs';

import puppeteer from 'puppeteer-core';

const OUT = process.env.SHOTS;
const EXPECT_FAIL = JSON.parse(process.env.EXPECT_FAIL);
mkdirSync(OUT, {recursive: true});

const cap = (name, value) => ({enabled: true, type: 'text', name, value});
const state = {
  serverType: 'remote',
  server: {remote: {hostname: '127.0.0.1', port: 4723, path: '/', ssl: false}},
  caps: [
    cap('platformName', 'Fake'),
    cap('appium:automationName', 'Fake'),
    cap('appium:deviceName', 'Fake'),
    cap('appium:app', process.env.FAKE_APP),
  ],
};
const url = `http://127.0.0.1:5199/?state=${encodeURIComponent(JSON.stringify(state))}&autoStart=1`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const browser = await puppeteer.launch({executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox']});
const page = await browser.newPage();
await page.setViewport({width: 1500, height: 950});
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message.split('\n')[0]));
await page.evaluateOnNewDocument(() => {
  window.frames_ = 0;
  const original = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => {
    window.frames_++;
    return original(callback);
  };
});

const failed = [];
const check = (name, ok, details = '') => {
  if (!ok) failed.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${details && ` | ${details}`}`);
};

// The nth visible element that matches the selector and, if given, the exact text
async function find(selector, {text, nth = 0} = {}) {
  const handle = await page.waitForFunction(
    (s, t, n) =>
      [...document.querySelectorAll(s)].filter(
        (e) => e.checkVisibility({visibilityProperty: true}) && (t === null || e.innerText.trim() === t),
      )[n],
    {timeout: 20000},
    selector,
    text ?? null,
    nth,
  );
  return handle.asElement();
}
const click = async (selector, options) => {
  await (await find(selector, options)).click();
  // Leave the element, so that its tooltip closes and does not cover the next one
  await page.mouse.move(2, 2);
  await sleep(500);
};
const values = async (nth = 0) => {
  const read = async (axis) => (await find(`input[placeholder="${axis}"]`, {nth})).evaluate((e) => e.value);
  return [await read('X'), await read('Y')];
};
const type = async (axis, text, nth = 0) => {
  const input = await find(`input[placeholder="${axis}"]`, {nth});
  await input.click({count: 3});
  await page.keyboard.type(text, {delay: 60});
  await sleep(500);
};
// A real mouse click on the screenshot; returns the coordinates that the Inspector shows for it
const pick = async (partX, partY) => {
  const box = await (await find('#screenshot')).boundingBox();
  await page.mouse.move(box.x + box.width * partX, box.y + box.height * partY, {steps: 4});
  await sleep(200);
  const shown = await page.evaluate(() => document.querySelector('[class*="coordinatesContainer"]').innerText);
  await page.mouse.click(box.x + box.width * partX, box.y + box.height * partY);
  await sleep(400);
  return shown.match(/\d+/g).join(',');
};
const setMove = async (nth) => {
  await click('.ant-tabs-content .ant-select', {nth});
  await click('.ant-select-item-option', {text: 'Move'});
};

let step = 'start of the session';
try {
  await page.goto(url, {waitUntil: 'domcontentloaded'});
  await page.waitForSelector('#screenshot', {timeout: 60000});
  await sleep(1500);
  step = 'opening the editor';
  await click('.ant-tabs-tab', {text: 'Gestures'});
  await click('button', {text: 'Create New Gesture'});
  await setMove(0);

  step = 'pick and type in %';
  await pick(0.5, 0.3);
  const picked = await values();
  check('a click on the screenshot fills X and Y', picked.every((v) => v !== ''), `X,Y ${picked}`);
  await page.evaluate(() => (window.frames_ = 0));
  await sleep(2000);
  const frames = await page.evaluate(() => window.frames_);
  check('nothing is repeated after the click', frames < 10, `${frames} animation frames asked for in 2 s`);
  await type('X', '42');
  check('typed X stays (%)', (await values())[0] === '42', `X ${(await values())[0]}, picked ${picked[0]}`);
  await type('Y', '17');
  check('typed Y stays (%)', (await values())[1] === '17', `Y ${(await values())[1]}, picked ${picked[1]}`);
  await page.screenshot({path: `${OUT}/typed.png`});

  step = 'second click';
  await pick(0.5, 0.3);
  check('a click on the same point is applied again', `${await values()}` === `${picked}`, `X,Y ${await values()}`);
  await pick(0.3, 0.2);
  const moved = await values();
  check('a click on another point is applied', moved.every((v, i) => v !== '' && v !== picked[i]), `X,Y ${moved}`);

  step = 'pixels';
  await click('button', {text: 'px'});
  const shown = await pick(0.6, 0.25);
  check('picked pixels are the ones shown', `${await values()}` === shown, `X,Y ${await values()}, shown ${shown}`);
  await type('X', '100');
  check('typed X stays (px)', (await values())[0] === '100', `X ${(await values())[0]}, picked ${shown.split(',')[0]}`);
  await click('button', {text: '%'});

  step = 'second action';
  await pick(0.4, 0.4);
  const first = await values(0);
  await click('button[aria-label="Add"]');
  await setMove(1);
  check('a new action gets no old click', `${await values(1)}` === ',', `X,Y ${await values(1)}`);
  await pick(0.7, 0.1);
  check('a click only changes the selected action', `${await values(0)}` === `${first}`, `X,Y ${await values(0)}`);
  check('the selected action gets the click', (await values(1)).every((v) => v !== ''), `X,Y ${await values(1)}`);
  await click('button[aria-label="Delete"]', {nth: 1});
  check('the action can be taken out while the picker is on', `${await values(0)}` === `${first}`);
  check('no errors on the page', pageErrors.length === 0, pageErrors.join(' ; '));
} catch (e) {
  check(`stopped at: ${step}`, false, e.message.split('\n')[0]);
}
await page.screenshot({path: `${OUT}/end.png`});
console.log(`${await browser.version()}, ${failed.length} failed`);
await browser.close();
const asExpected = JSON.stringify(failed.sort()) === JSON.stringify(EXPECT_FAIL.sort());
console.log(asExpected ? 'as expected' : `NOT as expected, wanted: ${JSON.stringify(EXPECT_FAIL)}`);
process.exit(asExpected ? 0 : 1);

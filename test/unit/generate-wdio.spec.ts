// Fork-only check, never part of the PR: writes the generated WebdriverIO file for every recordable action.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

import {it} from 'vitest';

import {COMMAND_DEFINITIONS, TOP_LEVEL_COMMANDS} from '../../app/common/renderer/constants/commands.js';
import JsWdIoFramework from '../../app/common/renderer/lib/client-frameworks/js-wdio.js';

const SAMPLE: Record<string, unknown> = {
  script: 'mobile: test',
  args: [{key: 'value', list: [1, null]}],
  settings: {imageMatchThreshold: 0.5, flag: true, name: 'x'},
  implicit: 1,
  pageLoad: 2,
  type: 'window',
  name: 'NATIVE_APP',
  orientation: 'LANDSCAPE',
  location: {latitude: 1.5, longitude: -2.5, altitude: 100},
  x: 0,
  y: 0,
  z: 90,
  appPath: '/tmp/app.apk',
  appId: 'com.example',
  path: '/sdcard/a.txt',
  data: 'Zm9v',
  url: 'https://appium.io',
  handle: 'window-1',
};
const move = (x: number, y: number) => ({type: 'pointerMove', duration: 0, x, y});
const down = {type: 'pointerDown', button: 0};
const up = {type: 'pointerUp', button: 0};
const pause = {type: 'pause', duration: 100};

const actions: Record<string, {action: string; params: unknown[]}[]> = {
  empty: [],
  executeScriptNoArgs: [{action: 'executeScript', params: [null, null, 'mobile: test', []]}],
  tap: [{action: 'tap', params: [null, null, {finger1: [move(10, 20), down, pause, up]}]}],
  swipe: [{action: 'swipe', params: [null, null, {finger1: [move(10, 20), down, move(30, 40), up]}]}],
  elementActions: [
    {action: 'findAndAssign', params: ['id', 'a', 'el1', false]},
    {action: 'findAndAssign', params: ['xpath', '//b', 'els2', true]},
    {action: 'elementClick', params: ['el1', null]},
    {action: 'elementClear', params: ['el1', null]},
    {action: 'elementSendKeys', params: ['els2', 0, 'text']},
  ],
};
const allCommands = Object.assign({}, TOP_LEVEL_COMMANDS, ...Object.values(COMMAND_DEFINITIONS));
for (const [name, def] of Object.entries(allCommands) as [string, {params?: {name: string}[]}][]) {
  actions[name] = [{action: name, params: [null, null, ...(def.params ?? []).map((p) => SAMPLE[p.name])]}];
}

it('writes the WebdriverIO files', function () {
  const dir = process.env.WDIO_OUT as string;
  mkdirSync(dir, {recursive: true});
  for (const [platform, automationName] of [
    ['Android', 'UiAutomator2'],
    ['iOS', 'XCUITest'],
  ]) {
    for (const [name, recorded] of Object.entries(actions)) {
      // Every file gets its own server path, so the fake server can tell the requests apart
      const path = `/${platform}_${name}`;
      const framework = new JsWdIoFramework(
        `http://127.0.0.1:4723${path}`,
        {protocol: 'http', host: '127.0.0.1', port: '4723', path},
        {platformName: platform, 'appium:automationName': automationName, 'appium:noReset': true},
      );
      framework.actions = recorded as never;
      writeFileSync(join(dir, `${platform}_${name}.mjs`), framework.getCodeString(true));
    }
  }
});

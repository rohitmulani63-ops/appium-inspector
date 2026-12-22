// Fork-only check, never part of the PR: writes the generated Java for every recordable action to disk.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

import {it} from 'vitest';

import {COMMAND_DEFINITIONS, TOP_LEVEL_COMMANDS} from '../../app/common/renderer/constants/commands.js';
import JavaJUnit4Framework from '../../app/common/renderer/lib/client-frameworks/java-junit4.js';
import JavaJUnit5Framework from '../../app/common/renderer/lib/client-frameworks/java-junit5.js';

const SAMPLE: Record<string, unknown> = {
  script: 'mobile: test',
  args: [{key: 'value', list: [1, null]}],
  settings: {imageMatchThreshold: 0.5, flag: true, name: 'x'},
  implicit: 1,
  pageLoad: 2,
  type: 'server',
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
  handle: 'CDwindow-1',
};
const move = (x: number, y: number) => ({type: 'pointerMove', duration: 0, x, y});
const down = {type: 'pointerDown', button: 0};
const up = {type: 'pointerUp', button: 0};
const pause = {type: 'pause', duration: 100};

const actions: Record<string, {action: string; params: unknown[]}[]> = {
  empty: [],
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

it('writes the Java files', function () {
  for (const [platform, automationName] of [
    ['Android', 'UiAutomator2'],
    ['iOS', 'XCUITest'],
  ]) {
    for (const [junit, Framework] of Object.entries({j4: JavaJUnit4Framework, j5: JavaJUnit5Framework})) {
      for (const [name, recorded] of Object.entries(actions)) {
        const framework = new Framework(
          'http://127.0.0.1:4723',
          {protocol: 'http', host: '127.0.0.1', port: '4723', path: '/'},
          {platformName: platform, 'appium:automationName': automationName, 'appium:noReset': true},
        );
        framework.actions = recorded as never;
        const cls = `${platform}_${junit}_${name}`;
        const dir = join(process.env.JAVA_OUT as string, junit);
        mkdirSync(dir, {recursive: true});
        // Only the class name differs from what the Recorder shows, so all files fit in one javac call
        writeFileSync(
          join(dir, `${cls}.java`),
          framework.getCodeString(true).replace('public class SampleTest', `public class ${cls}`),
        );
      }
    }
  }
});

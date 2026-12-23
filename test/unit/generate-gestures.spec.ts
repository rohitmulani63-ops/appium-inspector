// Fork-only check, never part of a PR: writes recorded tests with repeated gestures and repeated commands, for every client.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

import {it} from 'vitest';

import {COMMAND_DEFINITIONS, TOP_LEVEL_COMMANDS} from '../../app/common/renderer/constants/commands.js';
import DotNetNUnitFramework from '../../app/common/renderer/lib/client-frameworks/dotnet-nunit.js';
import JavaJUnit4Framework from '../../app/common/renderer/lib/client-frameworks/java-junit4.js';
import JavaJUnit5Framework from '../../app/common/renderer/lib/client-frameworks/java-junit5.js';
import JsOxygenFramework from '../../app/common/renderer/lib/client-frameworks/js-oxygen.js';
import JsWdIoFramework from '../../app/common/renderer/lib/client-frameworks/js-wdio.js';
import PythonFramework from '../../app/common/renderer/lib/client-frameworks/python.js';
import RobotFramework from '../../app/common/renderer/lib/client-frameworks/robot.js';
import RubyFramework from '../../app/common/renderer/lib/client-frameworks/ruby.js';

type Step = {action: string; params: unknown[]};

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

const tap = (x: number, y: number): Step => ({
  action: 'tap',
  params: [null, null, {finger1: [move(x, y), down, pause, up]}],
});
const swipe = (x: number, y: number): Step => ({
  action: 'swipe',
  params: [null, null, {finger1: [move(x, y), down, move(x + 5, y + 5), up]}],
});
const click: Step[] = [
  {action: 'findAndAssign', params: ['accessibility id', 'login', 'el1', false]},
  {action: 'elementClick', params: ['el1', null]},
];

const cases: Record<string, Step[]> = {
  gesture_tap: [tap(1, 2)],
  gesture_swipe: [swipe(1, 2)],
  gesture_tap_tap: [tap(1, 2), tap(3, 4)],
  gesture_tap_swipe: [tap(1, 2), swipe(3, 4)],
  gesture_swipe_swipe: [swipe(1, 2), swipe(3, 4)],
  gesture_tap_click_swipe: [tap(1, 2), ...click, swipe(3, 4)],
  gesture_swipe_tap_swipe_tap: [swipe(1, 2), tap(3, 4), swipe(5, 6), tap(7, 8)],
};
const allCommands = Object.assign({}, TOP_LEVEL_COMMANDS, ...Object.values(COMMAND_DEFINITIONS));
for (const [name, def] of Object.entries(allCommands) as [string, {params?: {name: string}[]}][]) {
  const step = {action: name, params: [null, null, ...(def.params ?? []).map((p) => SAMPLE[p.name])]};
  cases[`once_${name}`] = [step];
  cases[`twice_${name}`] = [step, step];
}

const FRAMEWORKS = {
  j4: [JavaJUnit4Framework, 'java'],
  j5: [JavaJUnit5Framework, 'java'],
  cs: [DotNetNUnitFramework, 'cs'],
  wdio: [JsWdIoFramework, 'mjs'],
  oxygen: [JsOxygenFramework, 'cjs'],
  python: [PythonFramework, 'py'],
  ruby: [RubyFramework, 'rb'],
  robot: [RobotFramework, 'robot'],
} as const;

it('writes the files', function () {
  for (const [id, [Framework, ext]] of Object.entries(FRAMEWORKS)) {
    const dir = join(process.env.GEN_OUT as string, id);
    mkdirSync(dir, {recursive: true});
    for (const [name, recorded] of Object.entries(cases)) {
      const create = () => {
        const framework = new Framework(
          'http://127.0.0.1:4723',
          {protocol: 'http', host: '127.0.0.1', port: '4723', path: '/'},
          {platformName: 'Android', 'appium:automationName': 'UiAutomator2', 'appium:noReset': true},
        );
        framework.actions = recorded as never;
        return framework;
      };
      const code = create().getCodeString(true);
      // Only the class or namespace name differs from what the Recorder shows, so all files fit in one project
      const text = code
        .replace('public class SampleTest', `public class ${name}`)
        .replace('namespace AppiumTests;', `namespace AppiumTests.${name};`);
      if ((ext === 'java' || ext === 'cs') && text === code) {
        throw new Error(`nothing renamed in ${id} ${name}`);
      }
      writeFileSync(join(dir, `${name}.${ext}`), text);
      if (name === 'gesture_tap_click_swipe' && (id === 'j5' || id === 'cs')) {
        console.log(`SHOWN WITHOUT BOILERPLATE ${id}\n${create().getCodeString(false)}`);
        console.log(`SHOWN WITH BOILERPLATE ${id}\n${code}`);
      }
    }
  }
});

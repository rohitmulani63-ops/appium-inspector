// Fork-only check, never part of the PR: writes the generated C# for every recordable action to disk.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

import {it} from 'vitest';

import {COMMAND_DEFINITIONS, TOP_LEVEL_COMMANDS} from '../../app/common/renderer/constants/commands.js';
import {ALL_STRATEGIES} from '../../app/common/renderer/constants/locator-strategies.js';
import DotNetNUnitFramework from '../../app/common/renderer/lib/client-frameworks/dotnet-nunit.js';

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
for (const [key, strategy] of Object.entries(ALL_STRATEGIES)) {
  actions[`find_${key}`] = [{action: 'findAndAssign', params: [strategy, 'a', 'el1', false]}];
}
actions.setOrientationPortrait = [{action: 'setOrientation', params: [null, null, 'PORTRAIT']}];
actions.setGeoLocationNoAltitude = [{action: 'setGeoLocation', params: [null, null, {latitude: 1.5, longitude: -2.5}]}];
actions.twoTaps = [...actions.tap, ...actions.tap];

// The last value says whether all actions are written for the driver, or only the empty test
const TARGETS: [string, string, boolean][] = [
  ['Android', 'UiAutomator2', true],
  ['iOS', 'XCUITest', true],
  ['mac', 'Mac2', true],
  ['Windows', 'Windows', true],
  ['Android', 'Chromium', false],
  ['iOS', 'Safari', false],
  ['Android', 'Gecko', false],
];

it('writes the C# files', function () {
  const dir = process.env.CS_OUT as string;
  const runDir = process.env.CS_RUN_OUT as string;
  mkdirSync(dir, {recursive: true});
  mkdirSync(runDir, {recursive: true});
  const optionChecks: string[] = [];
  for (const [platform, automationName, all] of TARGETS) {
    for (const [name, recorded] of Object.entries(actions)) {
      if (!all && name !== 'empty') {
        continue;
      }
      const framework = new DotNetNUnitFramework(
        'http://127.0.0.1:4723',
        {protocol: 'http', host: '127.0.0.1', port: '4723', path: '/'},
        {
          platformName: platform,
          'appium:automationName': automationName,
          'appium:deviceName': 'device',
          'appium:platformVersion': '16',
          'appium:app': '/tmp/app.apk',
          'appium:noReset': true,
        },
      );
      framework.actions = recorded as never;
      const id = `${automationName}_${name}`;
      const code = framework.getCodeString(true);
      if (!code.includes('namespace AppiumTests;')) {
        throw new Error('the namespace line was not found');
      }
      if (name === 'empty') {
        const lines = code.split('\n').filter((line) => line.trim().startsWith('options.'));
        if (lines.length !== 6) {
          throw new Error('the option lines were not found');
        }
        optionChecks.push(`Check("${automationName}", options => {\n${lines.join('\n')}\n});`);
      }
      // Only the namespace differs from what the Recorder shows, so all files fit in one project
      writeFileSync(join(dir, `${id}.cs`), code.replace('namespace AppiumTests;', `namespace AppiumTests.${id};`));
    }
  }
  // Runs the generated option lines, which need no server
  writeFileSync(
    join(runDir, 'Program.cs'),
    `using System;
using OpenQA.Selenium.Appium;

var failed = 0;
void Check(string name, Action<AppiumOptions> fill)
{
    try
    {
        var options = new AppiumOptions();
        fill(options);
        Console.WriteLine(name + " OK " + options.ToCapabilities());
    }
    catch (Exception e)
    {
        failed++;
        Console.WriteLine(name + " THROWS " + e.GetType().Name + ": " + e.Message);
    }
}
${optionChecks.join('\n')}
Console.WriteLine("option checks failed: " + failed);
return failed;
`,
  );
});

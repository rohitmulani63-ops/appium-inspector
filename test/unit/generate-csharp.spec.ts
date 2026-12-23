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
  // The lines for these commands also run against a small fake server, with the real client
  const serverFramework = new DotNetNUnitFramework(
    'http://127.0.0.1:4725',
    {protocol: 'http', host: '127.0.0.1', port: '4725', path: '/'},
    {},
  );
  serverFramework.actions = ['status', 'getWindowRect', 'setOrientation', 'setOrientationPortrait'].flatMap(
    (name) => actions[name],
  ) as never;
  const serverLines = serverFramework.getCodeString();
  serverFramework.actions = actions.status as never;
  const statusLine = serverFramework.getCodeString();
  // Runs the generated option lines, which need no server, and then the lines above
  writeFileSync(
    join(runDir, 'Program.cs'),
    `using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using OpenQA.Selenium.Appium.Android;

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

var requests = new List<string>();
var statusFails = false;
var listener = new HttpListener();
listener.Prefixes.Add("http://127.0.0.1:4725/");
listener.Start();
_ = Task.Run(() =>
{
    while (true)
    {
        var context = listener.GetContext();
        var body = new StreamReader(context.Request.InputStream).ReadToEnd();
        var request = context.Request.HttpMethod + " " + context.Request.Url.AbsolutePath;
        var answer = "null";
        if (request == "POST /session")
        {
            answer = "{\\"sessionId\\":\\"s1\\",\\"capabilities\\":{\\"platformName\\":\\"Android\\"}}";
        }
        else
        {
            requests.Add(request + " " + body);
        }
        if (request == "GET /status") answer = "{\\"ready\\":true,\\"message\\":\\"fake server\\"}";
        if (request == "GET /session/s1/window/rect") answer = "{\\"x\\":1,\\"y\\":2,\\"width\\":300,\\"height\\":400}";
        if (request == "GET /status" && statusFails)
        {
            context.Response.StatusCode = 500;
            answer = "{\\"error\\":\\"unknown error\\",\\"message\\":\\"status failed\\",\\"stacktrace\\":\\"\\"}";
        }
        var bytes = Encoding.UTF8.GetBytes("{\\"value\\":" + answer + "}");
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.OutputStream.Write(bytes, 0, bytes.Length);
        context.Response.Close();
    }
});
var serverFailed = 0;
void Expect(string name, bool ok)
{
    Console.WriteLine("server check " + name + ": " + (ok ? "OK" : "FAILED"));
    if (!ok) serverFailed++;
}
try
{
    var serverOptions = new AppiumOptions { PlatformName = "Android", AutomationName = "UiAutomator2" };
    var _driver = new AndroidDriver(new Uri("http://127.0.0.1:4725"), serverOptions);
${serverLines}
    foreach (var got in requests) Console.WriteLine("server got: " + got);
    Expect("status asks GET /status once", requests.FindAll(r => r.StartsWith("GET /status ")).Count == 1);
    Expect("status value", status is Dictionary<string, object> values && Equals(values["ready"], true));
    Expect("windowRect value", windowRect == new Rectangle(1, 2, 300, 400));
    var orientations = requests.FindAll(r => r.StartsWith("POST /session/s1/orientation "));
    Expect("two orientation requests", orientations.Count == 2);
    Expect("landscape first", orientations.Count == 2 && orientations[0].Contains("\\"LANDSCAPE\\""));
    Expect("then portrait", orientations.Count == 2 && orientations[1].Contains("\\"PORTRAIT\\""));
    void AskStatus()
    {
${statusLine}
    }
    statusFails = true;
    var thrown = "nothing";
    try { AskStatus(); } catch (WebDriverException e) { thrown = e.Message; }
    Console.WriteLine("status error gives: " + thrown);
    Expect("status error throws", thrown.Contains("status failed"));
}
catch (Exception e)
{
    serverFailed++;
    Console.WriteLine("server check THROWS " + e);
}
Console.WriteLine("server checks failed: " + serverFailed);
return failed + serverFailed;
`,
  );
});

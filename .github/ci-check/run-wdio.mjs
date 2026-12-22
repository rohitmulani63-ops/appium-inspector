// Fork-only check: runs every generated file with the real webdriverio package against a fake server on
// 127.0.0.1. The generated main() catches its own errors and exits with 0, so the exit code proves nothing.
// A file only counts as good if the server got the expected request(s) and then the end of the session,
// and if no error was printed.
import {execFile} from 'node:child_process';
import {readdirSync} from 'node:fs';
import http from 'node:http';
import {join} from 'node:path';

const dir = process.argv[2];
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const SCRIPT = 'POST /execute/sync';
const APP = '{"appId":"com.example"}';
const DEVICE = '/appium/device';

// What each recorded action has to send. null = the generator only writes a TODO comment.
const EXPECTED = {
  empty: [],
  setTimeouts: null,
  executeScript: [`${SCRIPT} {"script":"mobile: test","args":[{"key":"value","list":[1,null]}]}`],
  executeScriptNoArgs: [`${SCRIPT} {"script":"mobile: test","args":[]}`],
  getDeviceTime: [`${SCRIPT} {"script":"mobile: getDeviceTime","args":[]}`],
  hideKeyboard: [`${SCRIPT} {"script":"mobile: hideKeyboard","args":[]}`],
  updateSettings: ['POST /appium/settings {"settings":{"imageMatchThreshold":0.5,"flag":true,"name":"x"}}'],
  getSettings: ['GET /appium/settings'],
  status: ['GET /status'],
  getSession: ['GET /'],
  getAppiumCommands: ['GET /appium/commands'],
  getAppiumExtensions: ['GET /appium/extensions'],
  getAppiumSessionCapabilities: ['GET /appium/capabilities'],
  getTimeouts: ['GET /timeouts'],
  getLogTypes: [/^GET (\/se)?\/log\/types$/],
  getLogs: [/^POST (\/se)?\/log \{"type":"window"\}$/],
  getAppiumContext: ['GET /context'],
  getAppiumContexts: ['GET /contexts'],
  switchAppiumContext: ['POST /context {"name":"NATIVE_APP"}'],
  getWindowRect: ['GET /window/rect'],
  takeScreenshot: ['GET /screenshot'],
  isKeyboardShown: [`GET ${DEVICE}/is_keyboard_shown`],
  getOrientation: ['GET /orientation'],
  setOrientation: ['POST /orientation {"orientation":"LANDSCAPE"}'],
  getGeoLocation: ['GET /location'],
  setGeoLocation: ['POST /location {"location":{"latitude":1.5,"longitude":-2.5,"altitude":100}}'],
  rotateDevice: ['POST /rotation {"x":0,"y":0,"z":90}'],
  installApp: [`POST ${DEVICE}/install_app {"appPath":"/tmp/app.apk"}`],
  isAppInstalled: [`POST ${DEVICE}/app_installed ${APP}`],
  activateApp: [`POST ${DEVICE}/activate_app ${APP}`],
  terminateApp: [`POST ${DEVICE}/terminate_app ${APP}`],
  removeApp: [`POST ${DEVICE}/remove_app ${APP}`],
  queryAppState: [`POST ${DEVICE}/app_state ${APP}`],
  pushFile: [`POST ${DEVICE}/push_file {"path":"/sdcard/a.txt","data":"Zm9v"}`],
  pullFile: [`POST ${DEVICE}/pull_file {"path":"/sdcard/a.txt"}`],
  pullFolder: [`POST ${DEVICE}/pull_folder {"path":"/sdcard/a.txt"}`],
  navigateTo: ['POST /url {"url":"https://appium.io"}'],
  getUrl: ['GET /url'],
  back: ['POST /back'],
  forward: ['POST /forward'],
  refresh: ['POST /refresh'],
  getTitle: ['GET /title'],
  getWindowHandle: ['GET /window'],
  closeWindow: ['DELETE /window'],
  switchToWindow: ['POST /window {"handle":"window-1"}'],
  getWindowHandles: ['GET /window/handles'],
  createWindow: ['POST /window/new {"type":"window"}'],
  tap: [/^POST \/actions .*"pointerMove".*"x":10,"y":20.*"pointerDown".*"pause".*"pointerUp"/],
  swipe: [/^POST \/actions .*"x":10,"y":20.*"pointerDown".*"x":30,"y":40.*"pointerUp"/],
  elementActions: [
    // v10 looks a single element up with /elements, to check that there is only one
    /^POST \/elements? \{"using":"id","value":"a"\}$/,
    'POST /elements {"using":"xpath","value":"//b"}',
    'POST /element/1/click',
    'POST /element/1/clear',
    /^POST \/element\/1\/value \{"text":"text"/,
  ],
};
const KNOWN = new Set(
  Object.values(EXPECTED)
    .flat()
    .filter((e) => typeof e === 'string')
    .map((e) => e.split(' ').slice(0, 2).join(' ')),
);
for (const route of ['GET /log/types', 'POST /log', 'GET /se/log/types', 'POST /se/log', 'POST /actions']) KNOWN.add(route);
// v10 sets the script timeout itself when an iOS session starts
for (const route of ['POST /timeouts', 'POST /element', 'DELETE /actions']) KNOWN.add(route);
for (const route of ['POST /element/1/value', 'GET /element/1/displayed', 'GET /element/1/enabled']) {
  KNOWN.add(route);
}

const ANSWERS = {
  'POST /element': {[ELEMENT]: '1'},
  'POST /elements': [{[ELEMENT]: '1'}, {[ELEMENT]: '2'}],
  // as in the WebDriver spec: the windows that are left
  'DELETE /window': ['window-1'],
  'GET /context': 'NATIVE_APP',
  'GET /contexts': ['NATIVE_APP'],
  'GET /window/handles': ['window-1'],
  'GET /window': 'window-1',
  'GET /window/rect': {x: 0, y: 0, width: 100, height: 200},
  'GET /element/1/displayed': true,
  'GET /element/1/enabled': true,
};
const requests = {};
const unknownRoutes = new Set();

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const send = (code, value) => {
      res.writeHead(code, {'content-type': 'application/json'});
      res.end(JSON.stringify({value}));
    };
    const [, name, url] = req.url.match(/^\/([^/]+)(\/.*)$/) ?? [null, 'unknown', req.url];
    const log = (requests[name] ??= []);
    if (req.method === 'POST' && url === '/session') {
      log.push('start');
      const platformName = name.split('_')[0];
      const automationName = platformName === 'iOS' ? 'XCUITest' : 'UiAutomator2';
      return send(200, {sessionId: name, capabilities: {platformName, 'appium:automationName': automationName}});
    }
    const route = url.replace(/^\/session\/[^/]+/, '') || '/';
    if (req.method === 'DELETE' && route === '/') {
      log.push('end');
      return send(200, null);
    }
    const key = `${req.method} ${route}`;
    log.push(`${key} ${body}`.trim());
    if (!KNOWN.has(key)) {
      unknownRoutes.add(`${name}: ${key} ${body.slice(0, 200)}`);
      return send(404, {error: 'unknown command', message: 'not known to the fake server', stacktrace: ''});
    }
    if (key === 'POST /elements' && JSON.parse(body).using === 'id') return send(200, [{[ELEMENT]: '1'}]);
    return send(200, ANSWERS[key] ?? null);
  });
});
await new Promise((resolve) => server.listen(4723, '127.0.0.1', resolve));

const files = readdirSync(dir)
  .filter((f) => f.endsWith('.mjs'))
  .sort();
console.log(`generated files: ${files.length}`);
const missing = files.filter((f) => !(f.replace('.mjs', '').split('_')[1] in EXPECTED));
if (files.length !== Object.keys(EXPECTED).length * 2 || missing.length) {
  console.log(`expected ${Object.keys(EXPECTED).length * 2} files, unexpected ones: ${missing.join(', ')}`);
  process.exit(2);
}

const run = (file) =>
  new Promise((resolve) => {
    execFile(
      process.execPath,
      [file],
      {cwd: dir, timeout: 60000, env: {PATH: process.env.PATH, WDIO_LOG_LEVEL: 'error'}},
      (error, stdout, stderr) => resolve({error, out: `${stdout}${stderr}`}),
    );
  });

const bad = [];
const notImplemented = [];
const queue = [...files];
await Promise.all(
  Array.from({length: 4}, async () => {
    while (queue.length) {
      const file = queue.shift();
      const name = file.replace('.mjs', '');
      const {error, out} = await run(join(dir, file));
      const sent = requests[name] ?? [];
      const expected = EXPECTED[name.split('_')[1]];
      if (expected === null) notImplemented.push(name);
      // the expected requests, in this order, before the end of the session
      let at = 0;
      const lost = (expected ?? []).find((e) => {
        const i = sent.findIndex((r, n) => n >= at && (typeof e === 'string' ? r === e || r === `${e} {}` : e.test(r)));
        at = i + 1;
        return i === -1;
      });
      const printed = out.split('\n').find((l) => /error|wrong parameters|malformed/i.test(l));
      const reasons = [];
      if (printed) reasons.push(printed.trim());
      if (error) reasons.push(`process: ${error.message.split('\n')[0]}`);
      if (lost) reasons.push(`not sent: ${lost}`);
      if (sent.at(-1) !== 'end') reasons.push('did not reach the last line');
      if (reasons.length) bad.push(`${name} | ${reasons.join(' | ')}`);
    }
  }),
);
server.close();

console.log(`files that fail: ${bad.length} of ${files.length}`);
for (const line of bad.sort()) console.log(`  ${line}`);
console.log(`not counted as a working command (generator writes a TODO comment): ${notImplemented.sort().join(', ')}`);
console.log(`routes the fake server does not know: ${unknownRoutes.size}`);
for (const line of [...unknownRoutes].sort()) console.log(`  ${line}`);
console.log('--- requests per file (Android)');
for (const name of Object.keys(requests).filter((n) => n.startsWith('Android_')).sort()) {
  console.log(`${name}: ${requests[name].slice(0, 12).join(' ; ').slice(0, 700)}`);
}
process.exit(bad.length || unknownRoutes.size ? 1 : 0);

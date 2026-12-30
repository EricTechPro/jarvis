// Onboarding Vertex AI save confirmation & unsaved-draft guard: real onboarding/index.html + onboarding.js in linkedom inside node:vm.
// Zero network, zero browser, zero credentials. Run: node test/vertex-onboarding.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';

const ROOT = new URL('../../../onboarding/', import.meta.url);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const html = fs.readFileSync(new URL('index.html', ROOT), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const w = parseHTML(html);
const noop = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : noop), apply: () => noop, construct: () => noop });
const sent = [];
const page = {
  matchMedia: () => ({ matches: true, addEventListener() {} }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
  Jarvis: noop,
  requestAnimationFrame: () => 0, cancelAnimationFrame() {}, performance, Date, Math, JSON, Promise, Map, Set, setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams,
  location: { search: '?platform=win32&step=3&voicemode=live&livebackend=vertex&adc=1' },
  navigator: { platform: 'Win32', userAgent: 'Windows' },
  console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
  fetch: () => Promise.resolve({ json: () => ({}) }),
  CSS: { escape: (s) => String(s).replace(/["\\]/g, '\\$&') },
  getComputedStyle: () => ({ rowGap: '0', getPropertyValue: () => '' }),
  document: w.document,
};
for (const k of ['Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'Node', 'HTMLElement']) if (k in w.window) page[k] = w.window[k];
page.window = page; page.self = page;
page.addEventListener = () => {}; page.removeEventListener = () => {};
// Intercept preview() IPC? Use __TAURI__ so onboarding sends directly into `sent`.
page.__TAURI__ = {
  core: {
    invoke: async (cmd, args) => {
      if (cmd === 'sidecar_send') sent.push(JSON.parse(JSON.stringify(args.msg)));
      if (cmd === 'perm_status') return { type: 'perms', mic: 'granted', input: true };
      return undefined;
    },
  },
};
w.window.HTMLCanvasElement.prototype.getContext = () => noop;
w.window.HTMLElement.prototype.focus = function () {};
w.window.HTMLElement.prototype.scrollIntoView = function () {};
w.window.HTMLElement.prototype.getClientRects = () => [];
w.window.HTMLElement.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, width: 10, height: 10, right: 10, bottom: 10 });
w.window.HTMLElement.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
Object.defineProperty(w.window.HTMLSelectElement.prototype, 'value', { get() { return this._val ?? ''; }, set(v) { this._val = String(v); }, configurable: true });
if (!w.document.querySelector('meta')) {}
vm.runInContext(fs.readFileSync(new URL('onboarding.js', ROOT), 'utf8'), vm.createContext(page));

const $ = (q) => w.document.querySelector(q);
const pushState = (over = {}) => page.__onboard({
  kind: 'state',
  platform: 'win32',
  step: 3, // 'ai' step
  sound: true,
  look: 'jarvis',
  size: 'default',
  voice: true,
  actions: false,
  login: true,
  filesAsked: false,
  replies: 'text',
  voiceMode: 'live',
  liveBackend: 'vertex',
  vertexProject: '',
  vertexLocation: 'global',
  vertexLiveLocation: 'asia-south1',
  vertexStatus: { adcDetected: true, projectFromEnv: false },
  tts: 'gemini',
  geminiKey: false,
  geminiVoice: 'Kore',
  liveVoice: 'Kore',
  geminiVoices: [{ id: 'Kore', style: 'Firm' }],
  keys: { talk: ['control', 'option'], write: ['control', 'shift'], summon: 'Control+Shift+KeyS', snap: 'Control+Shift+KeyA' },
  connected: null,
  voiceModel: { status: 'missing', done: 0, total: 100, error: null, size: '670 MB' },
  oauth: [],
  apikey: [{ id: 'gemini', name: 'Gemini', connected: false, link: 'https://aistudio.google.com/apikey' }],
  ...over,
});

pushState();
await tick(20);
assert.equal($('#step-ai').hidden, false, 'starts on AI step');
assert.equal($('#vertex-form').hidden, false, 'Vertex form visible');

// 1. Clicking Save preserves confirmation message even if a state update arrives right after.
sent.length = 0;
$('#vx-project').value = 'example-project';
$('#vx-project').dispatchEvent(new page.Event('input'));
$('#vertex-form').dispatchEvent(new page.Event('submit', { cancelable: true }));
await tick(10);
assert.deepEqual(sent.at(-1), { type: 'ob_vertex', project: 'example-project', liveLocation: 'asia-south1', location: 'global' });
pushState({ vertexProject: 'example-project' });
page.__onboard({ kind: 'vertex', ok: true, message: 'Vertex AI Live settings saved.' });
assert.equal($('#vx-status').textContent, 'Vertex AI Live settings saved.');
// An unrelated subsequent state update must NOT overwrite the confirmation until the user edits.
pushState({ vertexProject: 'example-project' });
assert.equal($('#vx-status').textContent, 'Vertex AI Live settings saved.');

// 2. Editing clears the saved note; clicking Continue with unsaved draft sends ob_vertex and waits.
sent.length = 0;
$('#vx-project').value = 'bad project';
$('#vx-project').dispatchEvent(new page.Event('input'));
$('#next').dispatchEvent(new page.Event('click'));
await tick(10);
assert.deepEqual(sent.at(-1), { type: 'ob_vertex', project: 'bad project', liveLocation: 'asia-south1', location: 'global' });
assert.equal($('#step-ai').hidden, false, 'stays on AI step while waiting for save');

// Validation failure shows error and MUST NOT advance.
page.__onboard({ kind: 'vertex', ok: false, error: 'Project ID must be 6–30 characters.' });
await tick(10);
assert.equal($('#login-error').hidden, false);
assert.equal($('#login-error').textContent, 'Project ID must be 6–30 characters.');
assert.equal($('#vx-save').disabled, false);
assert.equal($('#step-ai').hidden, false, 'does not advance on invalid Vertex config');

// 3. Fixing the draft and clicking Continue saves first, then advances ONLY on ok: true.
sent.length = 0;
$('#vx-project').value = 'second-project';
$('#vx-project').dispatchEvent(new page.Event('input'));
$('#next').dispatchEvent(new page.Event('click'));
await tick(10);
assert.deepEqual(sent.at(-1), { type: 'ob_vertex', project: 'second-project', liveLocation: 'asia-south1', location: 'global' });
assert.equal($('#step-ai').hidden, false, 'still waiting before ok reply');
pushState({ vertexProject: 'second-project' });
page.__onboard({ kind: 'vertex', ok: true, message: 'Vertex AI Live settings saved.' });
await tick(10);
assert.equal($('#step-ai').hidden, true, 'advances after valid Vertex save');
assert.equal($('#step-voice').hidden, false, 'moved to voice step');

console.log('vertex onboarding tests: passed');
process.exit(0);

// Speaking page Live backend & Vertex AI settings: real panel/index.html + panel.js in linkedom inside node:vm.
// Zero network, zero browser, zero credentials. Run: node test/vertex-panel.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';

const ROOT = new URL('../../../panel/', import.meta.url);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const html = fs.readFileSync(new URL('index.html', ROOT), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const w = parseHTML(html);
const noop = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : noop), apply: () => noop, construct: () => noop });
const sent = [];
const capture = (...a) => { const s = a.map(String).join(' '); const m = s.match(/^\[preview\] would send (.*)$/); if (m) sent.push(JSON.parse(m[1])); };
const page = {
  matchMedia: () => ({ matches: true, addEventListener() {} }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, Jarvis: noop,
  requestAnimationFrame: () => 0, cancelAnimationFrame() {}, performance, Date, Math, JSON, Promise, Map, Set, setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams,
  location: { search: '?tab=speaking&voicemode=live' }, navigator: { platform: 'Win32', userAgent: 'Windows' },
  console: { log: capture, info() {}, warn() {}, error() {}, debug() {} },
  fetch: () => Promise.resolve({ json: () => ({ updates: [] }) }), CSS: { escape: (s) => String(s).replace(/["\\]/g, '\\$&') },
  getComputedStyle: () => ({ rowGap: '0', getPropertyValue: () => '' }),
  document: w.document,
};
for (const k of ['Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'Node', 'HTMLElement']) if (k in w.window) page[k] = w.window[k];
page.window = page; page.self = page;
page.addEventListener = () => {}; page.removeEventListener = () => {};
w.window.HTMLCanvasElement.prototype.getContext = () => noop;
w.window.HTMLElement.prototype.focus = function () {};
w.window.HTMLElement.prototype.getClientRects = () => [];
w.window.HTMLElement.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, width: 10, height: 10, right: 10, bottom: 10 });
w.window.HTMLElement.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
vm.runInContext(fs.readFileSync(new URL('panel.js', ROOT), 'utf8'), vm.createContext(page));

const real = page.__panel;
const pushState = (over) => {
  const base = { ...sampleState, ...over };
  real({ kind: 'state', state: base });
};
let sampleState = null;
page.__panel = (m) => {
  if (m.kind === 'state') sampleState = m.state;
  return real(m);
};
await tick(20);

const $ = (q) => w.document.querySelector(q);
// 1. Live mode with default AI Studio backend shows selector, hides Vertex form.
assert.ok($('[data-k="livebackend:aistudio"]'), 'AI Studio radio shown in Live mode');
assert.ok($('[data-k="livebackend:vertex"]'), 'Vertex AI radio shown in Live mode');
assert.equal($('#vx-project'), null, 'Vertex form hidden while AI Studio selected');

// 2. Classic mode hides Live backend selector and Vertex form.
pushState({ voiceMode: 'classic' });
await tick(10);
assert.equal($('[data-k="livebackend:vertex"]'), null, 'Live backend hidden in Classic mode');
assert.equal($('#vx-project'), null);

// 3. Vertex AI selected with missing local ADC shows defaults and non-blocking ADC guidance.
pushState({ voiceMode: 'live', liveBackend: 'vertex', vertexProject: '', vertexLiveLocation: 'asia-south1', vertexLocation: 'global', vertexStatus: { adcDetected: false, projectFromEnv: false } });
await tick(10);
assert.ok($('#vx-project'), 'Project ID field visible');
assert.equal($('#vx-live-loc').value, 'asia-south1', 'Live region defaults to asia-south1');
assert.equal($('#vx-text-loc').value, 'global', 'Text region defaults to global');
assert.match(w.document.body.textContent, /gcloud auth application-default login/);
assert.match(w.document.body.textContent, /Other supported ADC environments still work/);
assert.match(w.document.body.textContent, /Never paste service-account JSON keys/);

// 4. Saving Vertex settings sends panel_vertex with exact trimmed/form values.
sent.length = 0;
$('#vx-project').value = 'example-project';
$('#vx-live-loc').value = 'us-central1';
$('#vx-text-loc').value = 'global';
$('form[data-anim="vertex-live"]').dispatchEvent(new page.Event('submit', { cancelable: true }));
await tick(10);
assert.deepEqual(sent.at(-1), { type: 'panel_vertex', project: 'example-project', liveLocation: 'us-central1', location: 'global' });

// 5. Clicking Google AI Studio backend button sends livebackend_aistudio.
sent.length = 0;
$('[data-k="livebackend:aistudio"]').dispatchEvent(new page.Event('click'));
await tick(10);
assert.deepEqual(sent.at(-1), { type: 'menu', id: 'livebackend_aistudio' });

console.log('vertex panel tests: passed');
process.exit(0);

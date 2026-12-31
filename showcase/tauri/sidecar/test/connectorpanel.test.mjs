// The Connections tab's app library, with the real panel/index.html + panel.js in a linkedom DOM, in browser
// preview mode (sample data): open the library, filter it, click a card with no keys, then one with a key form.
// No browser, no network, no app. Run: npm test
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
// The panel's clock and its timers over a minute, so the test can let time pass.
let ahead = 0; const long = new Map();
class Clock extends Date { static now() { return Date.now() + ahead; } }
const later = (fn, ms, ...a) => { if (!(ms >= 60e3)) return setTimeout(fn, ms, ...a); const id = Symbol(); long.set(id, { fn, at: Clock.now() + ms }); return id; };
const forget = (id) => { if (!long.delete(id) && typeof id !== 'symbol') clearTimeout(id); };
const pass = (ms, asleep = false) => { ahead += ms; if (!asleep) for (const [id, t] of [...long]) if (t.at <= Clock.now()) { long.delete(id); t.fn(); } };
const capture = (...a) => { const s = a.map(String).join(' '); const m = s.match(/^\[preview\] would send (.*)$/); if (m) sent.push(JSON.parse(m[1])); };
const page = {
  matchMedia: () => ({ matches: true, addEventListener() {} }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, Jarvis: noop,
  requestAnimationFrame: () => 0, cancelAnimationFrame() {}, performance, Date: Clock, Math, JSON, Promise, Map, Set, setTimeout: later, clearTimeout: forget, setInterval, clearInterval, URLSearchParams,
  location: { search: '?tab=abilities' }, navigator: { platform: 'MacIntel', userAgent: 'Macintosh' },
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
await tick(20);

const $ = (q) => w.document.querySelector(q);
const $$ = (q) => [...w.document.querySelectorAll(q)];
const click = async (q) => { const n = $(q); assert.ok(n, `found ${q}`); n.dispatchEvent(new page.Event('click')); await tick(20); };
const type = async (q, value) => { const n = $(q); assert.ok(n, `found ${q}`); n.value = value; n.dispatchEvent(new page.Event('input')); await tick(20); };

assert.ok($('[data-k="tab-connections"]'), 'the Abilities page is open');
await click('[data-k="tab-connections"]');
assert.ok($('[data-k="setup:notion"]'), 'a saved connection has one Setup button');
await click('[data-k="setup:notion"]');
assert.ok($('[data-k="conngo-notion"]'), 'Setup opens one form with all the authorization fields');
await click('[data-k="conncancel-notion"]');
assert.ok($('#connsetup').hidden, 'Cancel closes the setup strip');
assert.ok(!$('.catcard'), 'the library starts closed');

// The strip goes with its page: another tab or page closes it and forgets what was typed, and so do ten idle minutes.
const openSetup = async () => {
  await click('[data-k="setup:googledrive"]');
  assert.equal($('#connsetup').hidden, false, 'the strip is open');
  const secret = $('#connsetup input');
  secret.value = 'half-typed'; secret.dispatchEvent(new page.Event('input'));
};
const leaves = [
  ['another tab', () => click('[data-k="tab-skills"]')],
  ['another page', () => click('#nav-general')],
  ['ten minutes', async () => { pass(10 * 60e3); await tick(20); }],
  ['ten minutes asleep behind a closed panel', async () => { page.__panelShut(); pass(10 * 60e3, true); page.__panelOpen(); await tick(20); }],
  ['Cancel', () => click('[data-k="conncancel-googledrive"]')],
];
for (const [what, leave] of leaves) {
  await openSetup();
  await leave();
  assert.ok($('#connsetup').hidden && !$('#connsetup input'), `${what} closes the setup strip`);
  await click('#nav-abilities');
  if (what === 'another tab') await click('[data-k="tab-connections"]');
  await click('[data-k="setup:googledrive"]');
  assert.ok($$('#connsetup input').every((n) => !n.value), `${what} forgets the typed values`);
  await click('[data-k="setup-close"]');
}

// Going to the browser for the client secret closes the panel, as any click elsewhere does: the strip and what's in it stay.
const away = async () => { page.__panelShut(); pass(9 * 60e3); await tick(20); page.__panelOpen(); await tick(20); };
await openSetup();
await away();
assert.equal($('#connsetup').hidden, false, 'the strip is still open when the panel comes back');
assert.equal($('#connsetup input').value, 'half-typed', 'with what was typed');
await type('#connsetup input', 'half-typed-more');
pass(9 * 60e3); await tick(20);
assert.equal($('#connsetup input')?.value, 'half-typed-more', 'typing starts the ten minutes again');

// Its connection removed, even from within the strip: it closes, so a save can't bring the connection back.
const show = page.__panel; let state = null;
page.__panel = (m) => { if (m.kind === 'state') state = m.state; return show(m); };
await click('[data-k="mcp:allow:linear"]'); await tick(150); await click('[data-k="mcp:allow:linear"]'); await tick(150);
const inField = $('#connsetup input');
Object.defineProperty(w.document, 'activeElement', { configurable: true, get: () => inField });
show({ kind: 'state', state: { ...state, connections: state.connections.filter((x) => x.name !== 'googledrive') } });
await tick(20);
assert.ok($('#connsetup').hidden && !$('#connsetup input'), 'removing the connection closes the strip');
delete w.document.activeElement;
show({ kind: 'state', state }); await tick(20);
assert.ok($('#connsetup').hidden, 'and it stays closed if the connection comes back');
page.__panel = show; sent.length = 0;

// State messages come at any time: the strip isn't rebuilt under someone typing in it, and is once they've left.
await click('[data-k="setup:googledrive"]');
let focused = $('#connsetup input');
Object.defineProperty(w.document, 'activeElement', { configurable: true, get: () => focused });
await click('[data-k="mcp:allow:linear"]'); await tick(150);
assert.equal($('#connsetup input'), focused, 'the field being typed in stays');
focused = null;
await click('[data-k="mcp:allow:linear"]'); await tick(150);
assert.ok($('#connsetup input'), 'still open');
// Its own buttons redraw it while the library is closed.
await click('#connsetup [data-k="authtoken-googledrive"]');
assert.equal($$('#connsetup input').length, 1, 'picking the access token shows its one field');
await click('#connsetup [data-k="authbrowser-googledrive"]');
await click('[data-k="setup-close"]');
assert.ok($('#connsetup').hidden, 'Close closes it');
delete w.document.activeElement;
sent.length = 0;

// "Always allow" is a switch on each connection: off at first, on with a click, and off again with another.
const allow = () => $('[data-k="mcp:allow:linear"]');
assert.equal(allow().getAttribute('aria-checked'), 'false');
assert.match(allow().closest('li').textContent, /issues, tasks, cards, notes, pages, documents, labels and drafts\. Anything else, or one that names people, shares or removes something, still asks/);
await click('[data-k="mcp:allow:linear"]'); await tick(150);
assert.ok(sent.some((m) => m.id === 'mcp:allow:linear'));
assert.equal(allow().getAttribute('aria-checked'), 'true');
assert.equal($('[data-k="mcp:allow:notion"]').getAttribute('aria-checked'), 'false', 'only that one');
await click('[data-k="mcp:allow:linear"]'); await tick(150);
assert.ok(sent.some((m) => m.id === 'mcp:ask:linear'));
assert.equal(allow().getAttribute('aria-checked'), 'false');
await click('[data-k="conn-browse"]');
assert.ok($$('.catcard').length >= 7, 'the app cards are there');
assert.ok($('[data-k="conn-context7"]'), 'a new app has a Connect card');
assert.ok($$('.catbar .btn').length >= 4, 'category chips');

// Search redraws just the library and keeps its input.
await type('#conn-q', 'figma');
assert.equal($$('.catcard').length, 1, 'search narrows the cards');
assert.match($('.catcard').textContent, /Figma/);
assert.equal($('#conn-q').value, 'figma', 'the search field keeps its value');

// A card with no keys connects on one click.
await type('#conn-q', 'memory');
await click('[data-k="conn-memory"]');
assert.ok(sent.some((m) => m.type === 'panel_conn_connect' && m.id === 'memory' && Object.keys(m.values).length === 0), 'one-click connect');

// A card whose service rejects automatic registration asks for its OAuth app first; the secret is masked.
await type('#conn-q', 'figma');
await click('[data-k="conn-figma"]');
const figmaFields = $$('.catkeys input');
assert.ok(figmaFields[0], 'the OAuth client form opened instead of a doomed one-click connect');
assert.equal(figmaFields[0].type, 'text', 'the client id is public configuration');
assert.equal(figmaFields[1]?.type, 'password', 'the client secret is masked');

// A card with a required field opens a key form, and sends the value when connected.
await type('#conn-q', 'filesystem');
await click('[data-k="conn-filesystem"]');
const field = $('.catkeys input');
assert.ok(field, 'the key form opened');
assert.equal(field.type, 'text', "a folder isn't a secret, so it can be read while typing");
field.value = 'C:\\Users\\me\\Docs';
field.dispatchEvent(new page.Event('input'));
await tick(10);
await click('[data-k="conngo-filesystem"]');
const call = sent.filter((m) => m.type === 'panel_conn_connect' && m.id === 'filesystem').at(-1);
assert.deepEqual(call, { type: 'panel_conn_connect', id: 'filesystem', values: { PATH: 'C:\\Users\\me\\Docs' }, method: 'browser' }, 'the key goes back in the message');

// A connection saved without its OAuth client id offers Reconnect, with a plain-text client id field.
await type('#conn-q', 'googledrive');
await click('[data-k="conn-googledrive"]');
const clientField = $('.catkeys input');
assert.ok(clientField, 'the OAuth client id form opened');
assert.equal(clientField.type, 'text', 'a client id is public config, not masked like a token');
assert.ok($('[data-k="authbrowser-googledrive"]') && $('[data-k="authtoken-googledrive"]'), 'both authorization methods are offered');
assert.ok($('[data-k="oauthsetup-googledrive"]'), 'a link opens the Google OAuth client setup');
clientField.value = 'client-456.apps.googleusercontent.com';
clientField.dispatchEvent(new page.Event('input'));
await tick(10);
await click('[data-k="conngo-googledrive"]');
assert.deepEqual(sent.filter((m) => m.type === 'panel_conn_reconnect').at(-1),
  { type: 'panel_conn_reconnect', id: 'googledrive', values: { clientId: 'client-456.apps.googleusercontent.com' }, method: 'browser' }, 'reconnect sends the client id');

// The alternative authorization option: paste a temporary access token instead of using the browser.
await click('[data-k="conn-googledrive"]');
await click('[data-k="authtoken-googledrive"]');
const tokenField = $('.catkeys input');
assert.ok(tokenField, 'the access-token field opened');
assert.equal(tokenField.type, 'password', 'a token is masked');
tokenField.value = 'ya29.temporary';
tokenField.dispatchEvent(new page.Event('input'));
await tick(10);
await click('[data-k="conngo-googledrive"]');
assert.deepEqual(sent.filter((m) => m.type === 'panel_conn_reconnect').at(-1),
  { type: 'panel_conn_reconnect', id: 'googledrive', values: { accessToken: 'ya29.temporary' }, method: 'token' }, 'token authorization is sent as its own method');

// What's typed in a card is kept and forgotten as in the strip.
const cardForm = async () => { await click('[data-k="conn-figma"]'); await type('.catkeys input', 'half-typed'); };
await type('#conn-q', 'figma');
await cardForm(); await away();
assert.equal($('.catkeys input')?.value, 'half-typed', 'a card form is kept while the panel is closed');
const back = async () => { await click('#nav-abilities'); };
for (const [what, leave] of [
  ['Cancel', () => click('[data-k="conncancel-figma"]')],
  ['another page', async () => { await click('#nav-general'); await back(); }],
  ['another tab', async () => { await click('[data-k="tab-skills"]'); await click('[data-k="tab-connections"]'); }],
  ['ten minutes', async () => { pass(10 * 60e3); await tick(20); }],
  ['hiding the library', async () => { await click('[data-k="conn-browse"]'); await click('[data-k="conn-browse"]'); }],
]) {
  if (!$('.catkeys')) await cardForm();
  await leave();
  assert.ok(!$('.catkeys'), `${what} closes the card form`);
}

// The Docs link uses the checked open_link path, not an arbitrary navigation.
await type('#conn-q', 'context7');
await click('[data-k="doc-context7"]');
assert.ok(sent.some((m) => m.type === 'open_link' && /context7/.test(m.url)), 'docs open through open_link');

// If the system browser doesn't open, the sidecar sends the real OAuth URL as a clickable fallback.
page.__panel({ kind: 'auth_url', name: 'Google Docs', url: 'https://accounts.google.com/o/oauth2/auth?client_id=abc' });
assert.ok($('[data-k="note-auth"]'), 'the sign-in fallback link is shown');
await click('[data-k="note-auth"]');
assert.ok(sent.some((m) => m.type === 'open_link' && m.url === 'https://accounts.google.com/o/oauth2/auth?client_id=abc'),
  'the fallback opens through the checked open_link path');
console.log('connectorpanel: library, search and connect ok');
process.exit(0); // the Home page's clock would keep the process running

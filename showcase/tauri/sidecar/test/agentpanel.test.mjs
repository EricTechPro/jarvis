// The research card's ends (showcase/jarvis/agent-panel.js): end() keeps the answer, and fail() keeps what already
// streamed with the reason under it. A small stand-in DOM: only what the card touches. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const noop = () => {};
const el = () => {
  const cls = new Set();
  const e = {
    style: {}, kids: [], own: '', className: '', lastElementChild: null, offsetWidth: 300, offsetHeight: 200, scrollTop: 0, scrollHeight: 0, clientHeight: 0,
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
    setAttribute: noop, addEventListener: noop, appendChild: (k) => e.kids.push(k), append: (...k) => e.kids.push(...k), replaceChildren: (...k) => { e.kids = k; },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 }),
  };
  // As in the DOM: an element's text is its children's, once it has any.
  Object.defineProperty(e, 'textContent', { get: () => (e.kids.length ? e.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join('') : e.own), set: (v) => { e.kids = []; e.own = v; } });
  return e;
};
const made = [], frames = [];
const flush = () => { while (frames.length) frames.shift()(); };
const document = { createElement: () => { const e = el(); made.push(e); return e; }, head: el(), body: el() };
const window = { Jarvis: {} };
vm.runInNewContext(fs.readFileSync(new URL('../../../jarvis/agent-panel.js', import.meta.url), 'utf8'), {
  window, document, localStorage: { removeItem: noop }, performance, innerWidth: 1440, innerHeight: 900, Math, Object, Set,
  requestAnimationFrame: (f) => frames.push(f), setTimeout: () => 0, clearTimeout: noop,
});
const panel = window.Jarvis.panel;
const body = () => made.find((e) => e.className === 'rp-body');
const shown = () => (flush(), body()).kids.map((k) => k.textContent).join('');
const status = () => made.find((e) => e.className === 'rp-status').textContent;
const said = () => (flush(), made).find((e) => e.className === 'rp-say').textContent;

panel.open({ status: 'Searching the web' }).append('Half an ans').end();
assert.equal(shown(), 'Half an ans');
assert.equal(status(), 'From the web');

panel.open().append('Half an answer');
panel.fail('Lost the connection.');
assert.equal(shown(), 'Half an answer\n\nLost the connection.', 'what streamed stays, the reason goes under it');
assert.equal(status(), "Couldn't finish");

panel.open();
panel.fail('Lost the connection.');
assert.equal(shown(), 'Lost the connection.', 'nothing streamed: just the reason');
panel.open().append('All of it');
panel.fail('');
assert.equal(shown(), 'All of it', 'no reason given: the text alone');
// Screen readers get the finished answer once (E3), not every streamed chunk.
panel.open().append('Done now');
assert.equal(said(), '');
panel.end();
assert.equal(said(), 'Done now');
console.log('research card end/fail tests: passed');

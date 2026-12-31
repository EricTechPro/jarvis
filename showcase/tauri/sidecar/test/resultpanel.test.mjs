// The results card's configurable close timer, including the pause while the cursor reads it. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const noop = () => {};
const els = [];
function node(tag) {
  const attrs = {}, kids = [], on = {};
  const classes = new Set();
  const base = {
    tag, attrs, style: {}, textContent: '', innerHTML: '', offsetWidth: 380, offsetHeight: 200,
    scrollHeight: 200, clientHeight: 200, scrollTop: 0,
    classList: { add(...c) { c.forEach((x) => classes.add(x)); }, remove(...c) { c.forEach((x) => classes.delete(x)); }, contains: (c) => classes.has(c) },
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute: (k) => attrs[k] ?? null,
    append(...c) { kids.push(...c); }, appendChild(c) { kids.push(c); }, replaceChildren(...c) { kids.length = 0; kids.push(...c); },
    get children() { return kids; }, get lastElementChild() { return kids.at(-1) ?? null; },
    addEventListener(t, f) { (on[t] ??= []).push(f); }, fire(t) { (on[t] ?? []).forEach((f) => f({})); },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 380, bottom: 200, width: 380, height: 200 }),
  };
  els.push(base);
  return base;
}
const document = { head: node('head'), body: node('body'), createElement: node };
let clock = 1000, timerId = 0;
const timers = [], rafs = [];
const ctx = {
  window: {}, document, Math, innerWidth: 1512, innerHeight: 982,
  performance: { now: () => clock }, localStorage: { removeItem: noop },
  requestAnimationFrame: (f) => { rafs.push(f); return rafs.length; },
  setTimeout: (f, ms) => { const id = ++timerId; timers.push({ id, f, at: clock + Math.max(0, Number(ms) || 0) }); return id; },
  clearTimeout: (id) => { const t = timers.find((x) => x.id === id); if (t) t.at = Infinity; },
};
const R = { safe: { top: 0, right: 0, bottom: 0, left: 0 }, panelSecs: null };
ctx.window.Jarvis = R;
vm.runInNewContext(fs.readFileSync(new URL('../../../jarvis/agent-panel.js', import.meta.url), 'utf8'), ctx);
const frames = () => { while (rafs.length) rafs.shift()(); };
const advance = (ms) => {
  const target = clock + ms;
  for (;;) {
    const due = timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at)[0];
    if (!due) { clock = target; return; }
    clock = due.at;
    due.at = Infinity;
    due.f();
  }
};
const card = () => els.find((e) => e.className === 'rp');
const start = (secs) => {
  R.panelSecs = secs;
  R.panel.open({ status: 'Searching the web' });
  frames();
  R.panel.end();
  frames();
};

start(5);
assert.equal(R.panel.isOpen, true);
advance(4999);
assert.equal(R.panel.isOpen, true, 'a custom duration does not close early');
advance(2);
assert.equal(R.panel.isOpen, false, 'the card closes after the chosen seconds');

start(null);
advance(59999);
assert.equal(R.panel.isOpen, true, 'automatic mode keeps the existing 60 seconds');
advance(2);
assert.equal(R.panel.isOpen, false);

start(0);
advance(59999);
assert.equal(R.panel.isOpen, true, 'an invalid duration falls back to automatic');
advance(2);
assert.equal(R.panel.isOpen, false);

// The cursor on the card stops the countdown; leaving goes on with the time that was left.
start(20);
advance(5000);
card().fire('pointerenter');
advance(60000);
assert.equal(R.panel.isOpen, true, 'hovering pauses the countdown');
card().fire('pointerleave');
advance(14999);
assert.equal(R.panel.isOpen, true, 'the 15 seconds left still count after a long read');
advance(2);
assert.equal(R.panel.isOpen, false);

// Little time left when the cursor came: leaving gives a moment to come back, not an instant close.
start(5);
advance(4900);
card().fire('pointerenter');
advance(10000);
card().fire('pointerleave');
advance(2999);
assert.equal(R.panel.isOpen, true, 'leaving never closes it at once');
card().fire('pointerenter');
advance(10000);
assert.equal(R.panel.isOpen, true, 'and coming back stops it again');
card().fire('pointerleave');
advance(3001);
assert.equal(R.panel.isOpen, false);

// Already on the card when the answer ends: the whole time starts when the cursor leaves.
R.panelSecs = 5;
R.panel.open();
frames();
card().fire('pointerenter');
R.panel.end();
frames();
advance(20000);
assert.equal(R.panel.isOpen, true);
card().fire('pointerleave');
advance(4999);
assert.equal(R.panel.isOpen, true);
advance(2);
assert.equal(R.panel.isOpen, false);

// Leaving a card that is still being written, or already closed, starts no countdown.
R.panelSecs = 1;
R.panel.open();
frames();
card().fire('pointerenter'); card().fire('pointerleave');
advance(10000);
assert.equal(R.panel.isOpen, true, 'still streaming');
R.panel.close();
card().fire('pointerleave');
R.panel.open();
frames();
advance(10000);
assert.equal(R.panel.isOpen, true, 'nothing left over closes the next one');
R.panel.close();

R.panelSecs = null;
R.panel.open({ status: 'Still searching' });
frames();
advance(10000);
assert.equal(R.panel.isOpen, true, 'streaming never starts the close timer');
R.panel.end();
frames();
advance(59999);
assert.equal(R.panel.isOpen, true);
advance(2);
assert.equal(R.panel.isOpen, false, 'the timer starts only when the answer ends');
console.log('results card timer tests: passed');

// The typing caret in the ask bubble (showcase/jarvis/agent.js). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const R = { clamp: (v, a, b) => Math.max(a, Math.min(b, v)), lerp: (a, b, t) => a + (b - a) * t };
vm.runInNewContext(fs.readFileSync(new URL('../../../jarvis/agent.js', import.meta.url), 'utf8'), { window: { Jarvis: R }, Math });
const lines = [{ start: 0, s: 'hello there' }, { start: 12, s: 'friend' }]; // "hello there friend", wrapped at the space
const at = (c) => ({ ...R.caretAt(lines, c) });

// Regression: the caret was always drawn at the end, so after moving back to fix a word, typing landed mid-text unseen.
assert.deepEqual(at(18), { li: 1, col: 6 }, 'at the end');
assert.deepEqual(at(3), { li: 0, col: 3 }, 'moved back into the first line');
assert.deepEqual(at(11), { li: 0, col: 11 }, 'on the space a wrap dropped: end of the first line');
assert.deepEqual(at(12), { li: 1, col: 0 }, 'start of the wrapped line');
assert.deepEqual(at(0), { li: 0, col: 0 });
assert.deepEqual({ ...R.caretAt([{ start: 0, s: '' }], 0) }, { li: 0, col: 0 }, 'empty text');

// An Allow question longer than its bubble: every line can be scrolled to, and what's out of sight is counted.
const { describeMcpCall } = await import('../safety.mjs');
const q = R.wrapText(describeMcpCall({ server: 'gmail', name: 'send_message', args: { body: 'The plan for Friday. '.repeat(20), to: Array.from({ length: 12 }, (_, i) => `person${i + 1}@example.com`), subject: 'Plan' } }), 38);
assert.ok(q.length > 7, 'longer than the seven rows a reply gets');
assert.deepEqual({ ...R.askView(q.length, 7, 0) }, { max: q.length - 7, at: 0, below: q.length - 7 }, 'opens at the start, and says how much is below');
assert.equal(R.askView(q.length, 7, 999).at, q.length - 7, 'scrolls to its last line');
assert.equal(R.askView(q.length, 7, 999).below, 0);
assert.equal(R.askView(q.length, 7, q.length - 8.5).below, 2, 'a line half in sight still counts');
assert.deepEqual({ ...R.askView(3, 7, 2) }, { max: 0, at: 0, below: 0 }, 'one that fits');
console.log('caret tests passed');

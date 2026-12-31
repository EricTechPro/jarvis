// The reply-bubble duration setting and the canvas bubble's dwell calculation. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { REPLY_SECS_MAX, PANEL_SECS_MAX, replySecs, panelSecs } from '../speech.mjs';

assert.equal(replySecs(null), null);
assert.equal(replySecs(''), null);
assert.equal(replySecs(1), 1);
assert.equal(replySecs('12.5'), 12.5);
assert.equal(replySecs(REPLY_SECS_MAX), REPLY_SECS_MAX);
for (const bad of [0, -1, REPLY_SECS_MAX + 1, NaN, Infinity, false, {}, 'soon']) assert.equal(replySecs(bad), null, `invalid duration: ${String(bad)}`);

assert.equal(panelSecs(null), null);
assert.equal(panelSecs(''), null);
assert.equal(panelSecs(1), 1);
assert.equal(panelSecs('12.5'), 12.5);
assert.equal(panelSecs(PANEL_SECS_MAX), PANEL_SECS_MAX);
for (const bad of [0, -1, PANEL_SECS_MAX + 1, NaN, Infinity, false, {}, 'soon']) assert.equal(panelSecs(bad), null, `invalid results-card duration: ${String(bad)}`);

const R = { clamp: (v, a, b) => Math.max(a, Math.min(b, v)), lerp: (a, b, t) => a + (b - a) * t };
const source = fs.readFileSync(new URL('../../../jarvis/agent.js', import.meta.url), 'utf8');
vm.runInNewContext(source, { window: { Jarvis: R }, Math });
assert.equal(R.replyDwell(12.5, 'short', false), 12.5, 'the canvas bubble uses the chosen seconds');
assert.equal(R.replyDwell(null, '', false), 1.3, 'automatic mode keeps the existing minimum');
assert.equal(R.replyDwell(null, 'x'.repeat(100), false), 2.6, 'automatic mode grows with the text');
assert.equal(R.replyDwell(null, 'x'.repeat(1000), true), 8, 'overflowing text keeps the existing longer maximum');
assert.equal(R.replyDwell(0, 'x'.repeat(100), false), 2.6, 'an invalid value falls back to automatic');
assert.ok(source.includes('R.replyDwell(R.replySecs, bb.text, bb.overflow)'), 'the bubble timer is wired to the setting');
console.log('reply bubble tests passed');

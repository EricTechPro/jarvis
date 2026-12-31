// The reply-bubble duration setting and the canvas bubble's dwell calculation. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { REPLY_SECS_MAX, PANEL_SECS_MAX, replySecs, panelSecs, bubbleText, BUBBLE_TEXTS } from '../speech.mjs';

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

// The text size: three names, anything else is the usual one; the overlay's bubbles scale their type, lines and width.
assert.deepEqual(BUBBLE_TEXTS, ['normal', 'large', 'larger']);
for (const s of BUBBLE_TEXTS) assert.equal(bubbleText(s), s);
for (const bad of [undefined, null, '', 'huge', 'constructor', 2, {}]) assert.equal(bubbleText(bad), 'normal', `invalid size: ${String(bad)}`);
assert.equal(R.bubbleZoom(), 1, 'the usual size until told otherwise');
const zooms = BUBBLE_TEXTS.map((s) => { R.bubbleText = s; return R.bubbleZoom(); });
assert.ok(zooms[0] === 1 && zooms[1] > 1.1 && zooms[2] > zooms[1] && zooms[2] <= 1.5, `each size is larger: ${zooms}`);
R.bubbleText = 'constructor';
assert.equal(R.bubbleZoom(), 1);
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
assert.match(side, /bubbleText: 'normal'/, 'the default is unchanged');
assert.match(side, /id\.startsWith\('bubbletext:'\)/, 'the panel can change it');
console.log('reply bubble tests passed');

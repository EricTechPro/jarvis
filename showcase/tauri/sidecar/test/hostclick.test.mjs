// The overlay's click-through (showcase/jarvis/host.js): a button that appears under a cursor that isn't moving takes
// the click without the mouse having to move first. Regression: "Don't install" needed three presses while the
// reply was still being spoken. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const noop = () => {};
const calls = [], timers = [];
const el = () => new Proxy({ style: {}, setAttribute: noop, addEventListener: noop, focus: noop }, { get: (t, k) => (k in t ? t[k] : noop) });
let over = false; // whether the page has something clickable under the cursor
const window = {
  __TAURI__: { core: { invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(true); } } },
  Jarvis: { ptr: () => over },
};
const ctx = {
  window, Jarvis: window.Jarvis, navigator: { platform: 'MacIntel' }, performance, Math, JSON, Promise, Set, Map, Array, Object, String, Number, RegExp, Date,
  document: { createElement: el, addEventListener: noop, body: el(), hidden: false },
  addEventListener: noop, setTimeout: noop, clearTimeout: noop, clearInterval: noop, setInterval: (f, ms) => { timers.push([f, ms]); return timers.length; },
  matchMedia: () => ({ matches: false, addEventListener: noop }), requestAnimationFrame: noop, innerWidth: 1512, innerHeight: 982,
};
vm.runInNewContext(fs.readFileSync(new URL('../../../jarvis/host.js', import.meta.url), 'utf8'), ctx);
const hot = () => calls.filter(([c]) => c === 'set_hot').map(([, a]) => a.hot);
const tick = () => timers.filter(([, ms]) => ms <= 200).forEach(([f]) => f());

window.__jarvisPtr(700, 120, 0);
assert.deepEqual(hot(), [false], 'nothing there: clicks go through');
over = true; // the Allow buttons grow into place under the resting cursor; the shell sends nothing new
tick();
assert.deepEqual(hot(), [false, true], 'the next check makes the window take the click');
tick();
assert.deepEqual(hot(), [false, true], 'no repeat while nothing changes');
over = false; tick();
assert.deepEqual(hot(), [false, true, false], 'and lets clicks through again once it has gone');
console.log('host click-through tests: passed');

// Regression (#108): hiding Jarvis (the summon keys) while it was talking left the voice going.
{
  let hidden = 0, hushed = 0, talking = true;
  const agent = { visible: true, hide: () => { hidden++; agent.visible = false; }, show: () => false, act: noop };
  window.Jarvis.tiles = [{ creature: { agent } }];
  window.Jarvis.voiceOut = { playing: () => talking, stop: () => { hushed++; talking = false; } };
  calls.length = 0;
  window.__jarvisHost({ kind: 'summon' });
  assert.equal(hidden, 1);
  assert.equal(hushed, 1, 'the voice stops');
  assert.ok(calls.some(([c, a]) => c === 'sidecar_send' && a.msg.type === 'menu' && a.msg.id === 'stop'), 'the answer stops too');
  // Not talking: hiding sends no stop.
  agent.visible = true; calls.length = 0;
  window.__jarvisHost({ kind: 'summon' });
  assert.ok(!calls.some(([c, a]) => c === 'sidecar_send' && a.msg.id === 'stop'));
  console.log('host hide-stops-voice tests: passed');
}

// A message that never reached the sidecar (none running, or restarting) reports false, so a button can undo itself.
{
  const results = [Promise.resolve(true), Promise.resolve(false), Promise.reject(new Error('no sidecar'))];
  const home = {};
  const w = { __TAURI__: { core: { invoke: (cmd) => (cmd === 'sidecar_send' ? results.shift() : Promise.resolve(true)) } }, Jarvis: { ptr: () => false, agentHome: home } };
  vm.runInNewContext(fs.readFileSync(new URL('../../../jarvis/host.js', import.meta.url), 'utf8'), { ...ctx, window: w, Jarvis: w.Jarvis });
  assert.deepEqual(await Promise.all([1, 2, 3].map(() => home.send({ type: 'agent_answer' }))), [true, false, false]);
  console.log('host send-result tests: passed');
}

// Send a blocked link through the real sidecar and check the message sent to the page.
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-link-'));
  try {
    const env = { ...process.env, HOME: home, USERPROFILE: home, JARVIS_DATA_DIR: path.join(home, 'data') };
    for (const k of Object.keys(env)) if (/_API_KEY$|^JARVIS_HANDS$|^JARVIS_AGENT$/.test(k)) delete env[k];
    // FTP is filtered out by Markdown. A malformed HTTPS destination still makes a clickable span.
    vm.runInNewContext(fs.readFileSync(new URL('../../../jarvis/markdown.js', import.meta.url), 'utf8'), ctx);
    const [link] = window.Jarvis.md.inline('[Source](https://[)');
    assert.equal(link.t, 'a');
    const input = ['ftp://example.org/', link.href].map((url) => JSON.stringify({ type: 'open_link', url }) + '\n').join('');
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../sidekick.mjs', import.meta.url))], {
      env, input, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    const messages = result.stdout.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
    assert.ok(messages.some(({ type, msg }) => type === 'ui' && msg?.kind === 'say' &&
      msg.text === 'Only web and email links open from a reply.'), 'blocked link reason reaches the overlay');
    const spoken = [];
    window.Jarvis.tiles[0].creature.agent.say = (text) => spoken.push(text);
    for (const { type, msg } of messages) if (type === 'ui' && msg?.kind === 'say') window.__jarvisHost(msg);
    assert.ok(spoken.includes("That isn't a valid link."), 'the host shows the reason for the clickable link');
    console.log('blocked link feedback tests: passed');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

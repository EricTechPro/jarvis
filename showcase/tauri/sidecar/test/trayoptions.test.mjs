// Tray menu check items kept in settings.json: the real sidekick.mjs spawned with a temp HOME and data dir, driven
// over its stdin line protocol. Each is ticked in the menu, told to the app, and still there after a restart. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linuxSession, seesPointer } from '../platform.mjs';

const SIDEKICK = fileURLToPath(new URL('../sidekick.mjs', import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tray-'));

function start() {
  const env = { ...process.env, HOME: home, USERPROFILE: home, JARVIS_DATA_DIR: path.join(home, 'data') };
  for (const k of Object.keys(env)) if (/_API_KEY$|^JARVIS_HANDS$|^JARVIS_AGENT$/.test(k)) delete env[k];
  const child = spawn(process.execPath, [SIDEKICK], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const out = [];
  let buf = '', err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdout.on('data', (d) => {
    buf += d;
    const lines = buf.split('\n'); buf = lines.pop();
    for (const l of lines) { try { out.push(JSON.parse(l)); } catch {} }
  });
  return {
    out,
    send: (m) => child.stdin.write(`${JSON.stringify(m)}\n`),
    // The first message from `from` on that matches, seen already or still to come.
    async next(pred, what, from = 0) {
      for (const t0 = Date.now(); Date.now() - t0 < 15000;) { const m = out.slice(from).find(pred); if (m) return m; await new Promise((r) => setTimeout(r, 20)); }
      assert.fail(`timed out waiting for ${what}\nstderr:\n${err.slice(-2000)}`);
    },
    async stop() { child.stdin.end(); child.kill(); await new Promise((r) => (child.exitCode != null || child.signalCode ? r() : child.once('exit', r))); },
  };
}
const ticked = (id, on) => (m) => m.type === 'menu' && m.items?.some((i) => i.id === id && i.checked === on);
const saved = async (key, value) => {
  const file = path.join(home, 'data', 'Jarvis', 'Data', 'settings.json');
  for (let i = 0; i < 300; i++) { try { if (JSON.parse(fs.readFileSync(file, 'utf8'))[key] === value) return; } catch {} await new Promise((r) => setTimeout(r, 50)); }
  assert.fail(`${key} was not saved as ${value}`);
};

try {
  const large = (on) => (m) => m.type === 'panel_large' && m.on === on;
  let s = start();
  await s.next(large(false), 'Large Panel off at first');
  await s.next(ticked('panel_large', false), 'Large Panel in the menu, not ticked');
  const from = s.out.length;
  s.send({ type: 'menu', id: 'panel_large' });
  await s.next(large(true), 'the app is told Large Panel is on', from);
  await s.next(ticked('panel_large', true), 'Large Panel ticked', from);
  await saved('panelLarge', true);
  await s.stop();

  // Follow the Cursor: on until switched off, sent to the overlay when it opens and when it changes. Not on Wayland,
  // where the pointer can't be seen over other apps.
  const follow = (on) => (m) => m.type === 'ui' && m.msg?.kind === 'follow' && m.msg.on === on;
  s = start();
  await s.next(large(true), 'Large Panel still on after a restart');
  if (seesPointer(process.platform, process.platform === 'linux' ? linuxSession() : '')) {
    s.send({ type: 'ui_ready' });
    await s.next(follow(true), 'the overlay is told to follow');
    await s.next(ticked('follow', true), 'Follow the Cursor ticked');
    s.send({ type: 'menu', id: 'follow' });
    await s.next(follow(false), 'the overlay is told to stay');
    await s.next(ticked('follow', false), 'and it is no longer ticked');
    await saved('followCursor', false);
    await s.stop();
    s = start();
    s.send({ type: 'ui_ready' });
    await s.next(follow(false), 'still off after a restart');
  }
  await s.stop();
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
console.log('tray options tests: passed');

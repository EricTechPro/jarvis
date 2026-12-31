// The panel's pages: every sidebar button has its pane and its render function, the About page is gone (nothing
// links to it, and an old request for it opens Home), and the Second brain page is there. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import { defaultKeys, hasHotkeys, linuxSession, writeChord } from '../platform.mjs';

const read = (p) => fs.readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const html = read('../../../panel/index.html'), js = read('../../../panel/panel.js');
const navPages = [...html.matchAll(/data-page="([a-z]+)"/g)].map((x) => x[1]);
const panes = [...html.matchAll(/id="pane-([a-z]+)"/g)].map((x) => x[1]);
const PANES = js.match(/const PANES = \{([^}]+)\}/)[1].split(',').map((x) => x.trim().split(':')[0].trim()).filter(Boolean);
assert.deepEqual(navPages, panes, 'a pane per sidebar button, in order');
assert.deepEqual(PANES, navPages, 'a render function per page, in order');
assert.ok(navPages.includes('secondbrain') && /function secondBrainPage\(\)/.test(js), 'the Second brain page');
assert.match(html, />Second brain</);
assert.match(js, /Reply bubble duration/);
assert.match(js, /Results card duration/);
assert.match(js, /Reply bubble text size/);

// About: no button, pane, render code or link left.
assert.ok(!navPages.includes('about') && !/nav-about|pane-about/.test(html));
assert.ok(!/aboutPage|function maker|const KEN\b|show\('about'/.test(js), 'no About render code');
for (const f of ['../sidekick.mjs', '../../src-tauri/src/main.rs', '../../../jarvis/host.js', '../../../onboarding/onboarding.js']) {
  let t = ''; try { t = read(f); } catch { continue; }
  assert.ok(!/openPanel\('about'\)|tab: 'about'|"about"\)|page=about/.test(t), `${f} opens no About page`);
}
// Its help links moved to General, and the manual says so.
assert.match(js, /group\('Help', null, null,[^]*Save diagnostics/);
const { aboutJarvis } = await import('../about.mjs');
const man = aboutJarvis({ name: 'R', looks: ['A', 'B'], mac: true, linux: false, snap: true, pointer: true, voice: true, hotkeys: true, wake: true });
assert.ok(!/and About \(|in About/.test(man), 'the manual has no About page');
assert.match(man, /Second brain \(/);

// A request for a page that's gone (an old 'about') falls back to Home instead of throwing: run show()'s guard.
const guard = js.match(/if \(!PANES\[name\]\) name = [^;]+;/)[0];
const show = vm.runInNewContext(`(name) => { ${guard} return name; }`, { PANES: Object.fromEntries(PANES.map((k) => [k, 1])) });
assert.equal(show('about'), 'home');
assert.equal(show('settings'), 'model');
assert.equal(show('secondbrain'), 'secondbrain');

// Shortcuts page: shared shortcutItem component for talk, write, and summon/snap/list with Record, Edit,
// Turn off, one-click free combos, and inline conflict alert.
assert.match(js, /function shortcutItem\(/);
assert.match(js, /shortcutItem\(sc\.talk/);
assert.match(js, /shortcutItem\(sc\.write/);
assert.match(js, /sc\.keys\.map\(\(k\) => shortcutItem\(k/);

function mountPanel() {
  const cleanHtml = html.replace(/<script[\s\S]*?<\/script>/g, '');
  const w = parseHTML(cleanHtml);
  const noop = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : noop), apply: () => noop, construct: () => noop });
  const sent = [];
  const timers = [], intervals = [];
  const globals = {
    matchMedia: () => ({ matches: true, addEventListener() {} }), innerWidth: 560, innerHeight: 560, devicePixelRatio: 1,
    Jarvis: noop, fetch: async () => ({ json: async () => ({ updates: [] }) }),
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, performance, Date, Math, JSON, Promise, Map, Set,
    setTimeout: (...a) => { const id = globalThis.setTimeout(...a); timers.push(id); return id; }, clearTimeout,
    setInterval: (...a) => { const id = globalThis.setInterval(...a); intervals.push(id); return id; }, clearInterval,
    URLSearchParams, CSS: { escape: (s) => String(s).replace(/[^\w-]/g, '\\$&') },
    location: { search: '' }, navigator: { platform: 'Win32', userAgent: 'Windows' }, console,
    __TAURI__: { core: { invoke: async (cmd, args) => { if (cmd === 'sidecar_send') sent.push(JSON.parse(JSON.stringify(args.msg))); return null; } } },
  };
  const listeners = new Map();
  const doc = w.document;
  const origDocAdd = doc.addEventListener.bind(doc);
  doc.addEventListener = (ev, fn, opts) => {
    if (!listeners.has(ev)) listeners.set(ev, []);
    listeners.get(ev).push(fn);
    return origDocAdd(ev, fn, opts);
  };
  const page = { ...globals, document: doc };
  for (const k of ['Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'Node', 'HTMLElement', 'getComputedStyle']) if (k in w.window) page[k] = w.window[k];
  page.window = page; page.self = page;
  page.addEventListener = () => {}; page.removeEventListener = () => {};
  w.window.HTMLCanvasElement.prototype.getContext = () => noop;
  w.window.HTMLElement.prototype.focus = function () {};
  w.window.HTMLElement.prototype.animate = () => ({ finished: Promise.resolve() });
  w.window.HTMLElement.prototype.getClientRects = function () { return this.hidden ? [] : [{ width: 10, height: 10 }]; };
  w.window.HTMLElement.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, width: 10, height: 10, right: 10, bottom: 10 });
  Object.defineProperty(w.window.HTMLSelectElement.prototype, 'value', { configurable: true,
    get() { return (this.querySelector('option[selected]') ?? this.querySelector('option'))?.getAttribute('value') ?? ''; },
    set(v) { for (const o of this.querySelectorAll('option')) o.toggleAttribute('selected', o.getAttribute('value') === String(v)); } });
  vm.runInContext(js, vm.createContext(page));
  return { page, doc, sent, listeners, cleanup: () => { timers.forEach(clearTimeout); intervals.forEach(clearInterval); } };
}

{
  const { page, doc, sent, listeners, cleanup } = mountPanel();
  try {
  page.__panel({
    kind: 'state',
    state: {
      version: '0.2.12', os: 'win', snap: true, status: { state: 'ready', text: 'Ready' }, busy: false, canNew: false,
      providers: [], localServers: [], recent: [], facts: [], commitments: [], jobs: [], skills: [], connections: [],
      look: 'jarvis', looks: [['jarvis', 'JARVIS']], name: 'JARVIS', size: 'default', sizes: [['default', 'Default']],
      replies: 'text', tts: 'fish', geminiVoices: [], geminiModels: [], fishModels: [], efforts: {},
      update: { available: null, checking: false, installing: false, result: null },
      shortcuts: {
        talk: { id: 'talk', mode: 'pair', value: 'control+option', words: 'Ctrl+Alt', pairs: [['control+option', 'Ctrl+Alt'], ['control+shift', 'Ctrl+Shift']], free: [{ accel: 'F8', words: 'F8' }], conflict: null },
        write: { id: 'write', mode: 'hotkey', value: 'Control+Alt+Space', words: 'Ctrl+Alt+Space', pairs: [['control+shift', 'Ctrl+Shift']], free: [{ accel: 'Alt+Shift+KeyW', words: 'Alt+Shift+W' }], conflict: null },
        keys: [
          { id: 'summon', mode: 'hotkey', value: 'Control+Alt+KeyS', words: 'Ctrl+Alt+S', warn: 'AltGr is Ctrl+Alt', free: [{ accel: 'F9', words: 'F9' }], conflict: null },
          { id: 'snap', mode: 'hotkey', value: 'Control+Alt+KeyA', words: 'Ctrl+Alt+A', free: [{ accel: 'F10', words: 'F10' }], conflict: { which: 'snap', accel: 'Control+Shift+KeyA', words: 'Ctrl+Shift+A', why: 'Another app already uses Ctrl+Shift+A.', kept: true, suggestions: [{ accel: 'F10', words: 'F10' }] } },
          { id: 'list', mode: 'off', value: 'off', words: 'Off', free: [{ accel: 'F10', words: 'F10' }], conflict: null },
        ],
      },
    },
  });
  doc.getElementById('nav-shortcuts').click();
  const pane = doc.getElementById('pane-shortcuts');
  assert.ok(pane.querySelector('[data-k="rec-talk"]') && pane.querySelector('[data-k="edit-talk"]') && pane.querySelector('[data-k="off-talk"]'));
  assert.ok(pane.querySelector('[data-k="rec-write"]') && pane.querySelector('[data-k="edit-write"]') && pane.querySelector('[data-k="off-write"]'));
  assert.ok(!pane.querySelector('[data-k="off-list"]'), 'Turn off is hidden when slot is already off');

  // Inline conflict alert with one-click suggestion + Dismiss.
  const alert = pane.querySelector('[role="alert"]');
  assert.ok(alert && /Ctrl\+Shift\+A/.test(alert.textContent), 'shows inline conflict alert');
  pane.querySelector('[data-k="sc-fix-snap-F10"]').click();
  assert.deepEqual(sent.at(-1), { type: 'menu', id: 'shortcut:snap:F10' });

  assert.match(pane.querySelector('.sc-warn').textContent, /AltGr/, 'a shortcut that clashes with typing says so');

  // Edit panel: custom dropdowns, free combos, and pair chips. A shortcut that's off starts at Ctrl+Shift on Windows.
  pane.querySelector('[data-k="edit-list"]').click();
  assert.deepEqual(sent.at(-1), { type: 'menu', id: 'shortcut_free:list' }, 'the editor asks which shortcuts are free');
  const mods = [...pane.querySelectorAll('[data-k^="sc-mod-list-"]')];
  assert.deepEqual(mods.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.k), ['sc-mod-list-Control', 'sc-mod-list-Shift']);
  assert.ok(!mods.some((b) => b.dataset.k.endsWith('Command')), 'no Win key');
  pane.querySelector('[data-k="edit-list"]').click();
  await new Promise((r) => setTimeout(r, 300)); // it folds away first
  pane.querySelector('[data-k="edit-write"]').click();
  assert.ok(/Available on your PC right now/.test(pane.textContent));
  pane.querySelector('[data-k="sc-mod-write-Control"]').click();
  pane.querySelector('[data-k="sc-key-write"]').value = 'KeyJ';
  pane.querySelector('[data-k="sc-key-write"]').dispatchEvent(new page.Event('change'));
  pane.querySelector('[data-k="sc-apply-write"]').click();
  assert.deepEqual(sent.at(-1), { type: 'menu', id: 'shortcut:write:Alt+KeyJ' });

  pane.querySelector('[data-k="edit-write"]').click();
  pane.querySelector('[data-k="sc-free-write-Alt+Shift+KeyW"]').click();
  assert.deepEqual(sent.at(-1), { type: 'menu', id: 'shortcut:write:Alt+Shift+KeyW' });

  // Record mode: standalone F8 is allowed, Shift+KeyA is rejected.
  pane.querySelector('[data-k="rec-talk"]').click();
  const kd = listeners.get('keydown')[0];
  kd({ key: 'A', code: 'KeyA', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false, preventDefault() {}, stopImmediatePropagation() {} });
  assert.match(doc.getElementById('note').textContent, /F8, F9 or F10/);
  kd({ key: 'F8', code: 'F8', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepEqual(sent.at(-1), { type: 'menu', id: 'shortcut:talk:F8' });
  // Wayland: the commands to bind, each with Copy.
  page.__panel({ kind: 'state', state: { version: '0.2.12', os: 'linux', wayland: true, status: { state: 'ready', text: 'Ready' }, providers: [], localServers: [], recent: [], facts: [], commitments: [], jobs: [], skills: [], connections: [], looks: [], sizes: [], geminiVoices: [], geminiModels: [], fishModels: [], efforts: {}, update: {}, shortcuts: null, bind: { ask: 'jarvis --ask', new: 'jarvis --new' } } });
  assert.match(pane.textContent, /New chat/);
  pane.querySelector('[data-k="bind-new"]').click();
  assert.deepEqual(sent.at(-1), { type: 'copy_bind', which: 'new' });
  } finally {
    cleanup();
  }
}

// The app's side: what's saved stays, a shortcut another app has puts back only its own slot, and clashes are refused.
if (hasHotkeys(process.platform, process.platform === 'linux' ? linuxSession() : '')) {
  const run = async (keys, body) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-shortcuts-')), data = path.join(home, 'data'), file = path.join(data, 'Jarvis', 'Data', 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ onboarded: true, introDone: true, ...(keys ? { keys } : {}) }));
    const child = spawn(process.execPath, [fileURLToPath(new URL('../sidekick.mjs', import.meta.url))], { env: { ...process.env, HOME: home, USERPROFILE: home, JARVIS_DATA_DIR: data, JARVIS_HANDS: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
    const out = [], waiting = new Set();
    createInterface({ input: child.stdout }).on('line', (line) => { let m; try { m = JSON.parse(line); } catch { return; } out.push(m); for (const w of waiting) w(); });
    const next = (pred, what, from) => new Promise((res, rej) => {
      const look = () => { const hit = out.slice(from).find(pred); if (hit) { clearTimeout(t); waiting.delete(look); res(hit); } };
      const t = setTimeout(() => { waiting.delete(look); rej(new Error(`timeout waiting for ${what}`)); }, 15000);
      waiting.add(look); look();
    });
    // Sends a message, then waits for what it causes.
    const send = (m, pred, what) => { const from = out.length; child.stdin.write(`${JSON.stringify(m)}\n`); return pred && next(pred, what, from); };
    const binds = (m) => m.type === 'keybinds', state = (test) => (m) => m.type === 'panel' && m.msg?.kind === 'state' && test(m.msg.state.shortcuts);
    // The settings file is written a moment after a change.
    const saved = async (test) => { for (let i = 0; i < 50; i++) { const k = JSON.parse(fs.readFileSync(file, 'utf8')).keys; if (k && test(k)) return k; await new Promise((r) => setTimeout(r, 100)); } throw new Error('timeout waiting for the saved keys'); };
    try { await body({ first: await next(binds, 'the first keybinds', 0), send, binds, state, out, saved }); } finally {
      child.kill();
      await new Promise((r) => (child.exitCode != null || child.signalCode ? r() : child.once('exit', r)));
      fs.rmSync(home, { recursive: true, force: true });
    }
  };
  const d = defaultKeys(process.platform), pick = (k) => ({ talk: k.talk, write: k.write, summon: k.summon, snap: k.snap, list: k.list });
  const write = writeChord(process.platform, d.talk, undefined);

  // No keys saved, keys from before type-to-ask, and a set of someone's own: all sent as they were.
  await run(null, async ({ first, send }) => {
    assert.deepEqual(pick(first), pick({ ...d, write }));
    // jarvis --new (a second launch hands it over) is the panel's New chat.
    await send({ type: 'cli', action: 'new' }, (m) => JSON.stringify(m).includes('Fresh start.'), 'a new chat from the command line');
  });
  await run({ talk: ['control', 'shift'], summon: 'Control+Alt+KeyS', snap: 'Control+Alt+ArrowUp', list: 'Control+Shift+KeyL' }, async ({ first }) => {
    assert.deepEqual(pick(first), { talk: ['control', 'shift'], write: writeChord(process.platform, ['control', 'shift'], undefined), summon: 'Control+Alt+KeyS', snap: 'Control+Alt+ArrowUp', list: 'Control+Shift+KeyL' });
  });
  const own = { talk: ['shift', 'option'], write: 'off', summon: 'Control+Alt+KeyS', snap: 'Control+Alt+ArrowUp', list: 'Alt+Space' };
  await run(own, async ({ first, send, binds, state, out, saved }) => {
    assert.deepEqual(pick(first), own);
    // Changing one leaves the rest, odd ones too.
    assert.deepEqual(pick(await send({ type: 'menu', id: 'shortcut:list:F9' }, (m) => binds(m) && m.list === 'F9', 'list changed')), { ...own, list: 'F9' });
    assert.deepEqual(pick(await saved((k) => k.list === 'F9')), { ...own, list: 'F9' });
    // Another app has a shortcut that was saved before: it's said, and the saved one stays for next time.
    await send({ type: 'panel_open' }, state((s) => s.keys), 'the panel');
    const refuse = (which, accel) => ({ type: 'keybind_error', which, accel, reason: 'external_app', error: 'taken', suggestions: ['F10', 'Control+Shift+KeyX'] });
    const s1 = await send(refuse('summon', own.summon), state((s) => s.keys[0].conflict), 'the conflict on summon');
    assert.equal(s1.msg.state.shortcuts.keys[0].conflict.kept, false);
    await new Promise((r) => setTimeout(r, 500));
    await saved((k) => k.summon === own.summon);
  });
  await run(null, async ({ send, binds, state, out, saved }) => {
    await send({ type: 'panel_open' }, state((s) => s.write.pairs.length), 'the panel');
    // The editor asks for free shortcuts for its own slot; ones that clash are left out.
    await send({ type: 'menu', id: 'shortcut_free:write' }, (m) => m.type === 'probe_hotkeys' && m.which === 'write', 'the probe');
    const bad = process.platform === 'darwin' ? 'Command+Space' : 'Alt+F4';
    const free = await send({ type: 'free_hotkeys', which: 'write', free: [bad, 'F10'] }, state((s) => s.write.free.length), 'free shortcuts');
    assert.deepEqual(free.msg.state.shortcuts.write.free.map((f) => f.accel), ['F10']);
    await send({ type: 'menu', id: 'shortcut:write:F8' }, (m) => binds(m) && m.write === 'F8', 'write on a key');
    await send({ type: 'menu', id: 'shortcut:snap:Control+Shift+KeyX' }, (m) => binds(m) && m.snap === 'Control+Shift+KeyX', 'snap picked');
    const back = await send({ type: 'keybind_error', which: 'snap', accel: 'Control+Shift+KeyX', reason: 'external_app', error: 'taken', suggestions: ['F10'] }, (m) => binds(m) && m.snap !== 'Control+Shift+KeyX', 'snap put back');
    assert.deepEqual([back.snap, back.write, back.summon], [d.snap, 'F8', d.summon], 'only the one that failed goes back');
    // A key the system keeps, and one that's taken here, change nothing.
    for (const accel of [bad, 'F8']) {
      const from = out.length;
      await send({ type: 'menu', id: `shortcut:list:${accel}` }, (m) => m.type === 'panel' && m.msg?.kind === 'note' && m.msg.bad !== false, `${accel} refused`);
      assert.ok(!out.slice(from).some(binds), `${accel} isn't set`);
    }
    await saved((k) => k.list === d.list && k.write === 'F8' && k.snap === d.snap);
    // Talk off, then a pair again.
    assert.equal((await send({ type: 'menu', id: 'shortcut:talk:off' }, binds, 'talk off')).talk, 'off');
    assert.deepEqual((await send({ type: 'menu', id: 'shortcut:talk:pair:control+shift' }, binds, 'talk pair')).talk, ['control', 'shift']);
  });
}

console.log('panel pages tests: passed');

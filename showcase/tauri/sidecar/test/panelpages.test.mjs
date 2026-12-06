// The panel's pages: every sidebar button has its pane and its render function, the About page is gone (nothing
// links to it, and an old request for it opens Home), and the Second brain page is there. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';

const read = (p) => fs.readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const html = read('../../../panel/index.html'), js = read('../../../panel/panel.js');
const navPages = [...html.matchAll(/data-page="([a-z]+)"/g)].map((x) => x[1]);
const panes = [...html.matchAll(/id="pane-([a-z]+)"/g)].map((x) => x[1]);
const PANES = js.match(/const PANES = \{([^}]+)\}/)[1].split(',').map((x) => x.trim().split(':')[0].trim()).filter(Boolean);
assert.deepEqual(navPages, panes, 'a pane per sidebar button, in order');
assert.deepEqual(PANES, navPages, 'a render function per page, in order');
assert.ok(navPages.includes('secondbrain') && /function secondBrainPage\(\)/.test(js), 'the Second brain page');
assert.match(html, />Second brain</);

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
        talk: { id: 'talk', mode: 'pair', value: 'control+option', words: 'Ctrl+Alt', pairs: [['control+option', 'Ctrl+Alt'], ['control+shift', 'Ctrl+Shift'], ['option+shift', 'Alt+Shift']], free: [{ accel: 'F8', words: 'F8' }], conflict: null },
        write: { id: 'write', mode: 'hotkey', value: 'Control+Alt+Space', words: 'Ctrl+Alt+Space', pairs: [['control+shift', 'Ctrl+Shift']], free: [{ accel: 'Alt+Space', words: 'Alt+Space' }], conflict: null },
        keys: [
          { id: 'summon', mode: 'hotkey', value: 'Control+Alt+KeyS', words: 'Ctrl+Alt+S', free: [{ accel: 'F9', words: 'F9' }], conflict: null },
          { id: 'snap', mode: 'hotkey', value: 'Control+Alt+KeyA', words: 'Ctrl+Alt+A', free: [{ accel: 'F10', words: 'F10' }], conflict: { which: 'snap', accel: 'Control+Shift+KeyA', words: 'Ctrl+Shift+A', reason: 'external_app', suggestions: [{ accel: 'F10', words: 'F10' }] } },
          { id: 'list', mode: 'off', value: 'off', words: 'Off', free: [{ accel: 'F11', words: 'F11' }], conflict: null },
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

  // Edit panel: custom dropdowns, free combos, and pair chips.
  pane.querySelector('[data-k="edit-write"]').click();
  assert.ok(/Available on your PC right now/.test(pane.textContent));
  pane.querySelector('[data-k="sc-mod-write-Control"]').click();
  pane.querySelector('[data-k="sc-key-write"]').value = 'KeyJ';
  pane.querySelector('[data-k="sc-key-write"]').dispatchEvent(new page.Event('change'));
  pane.querySelector('[data-k="sc-apply-write"]').click();
  assert.deepEqual(sent.at(-1), { type: 'menu', id: 'shortcut:write:Alt+KeyJ' });

  pane.querySelector('[data-k="edit-write"]').click();
  pane.querySelector('[data-k="sc-free-write-Alt+Space"]').click();
  assert.deepEqual(sent.at(-1), { type: 'menu', id: 'shortcut:write:Alt+Space' });

  // Record mode: standalone F8 is allowed, Shift+KeyA is rejected.
  pane.querySelector('[data-k="rec-talk"]').click();
  const kd = listeners.get('keydown')[0];
  kd({ key: 'A', code: 'KeyA', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false, preventDefault() {}, stopImmediatePropagation() {} });
  assert.match(doc.getElementById('note').textContent, /F8–F12/);
  kd({ key: 'F8', code: 'F8', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepEqual(sent.at(-1), { type: 'menu', id: 'shortcut:talk:F8' });
  } finally {
    cleanup();
  }
}

// Sidecar end-to-end: per-slot keybind_error recovery preserves other slots and surfaces free suggestions.
if (process.platform !== 'linux' || process.env.JARVIS_SESSION === 'x11' || (!process.env.WAYLAND_DISPLAY && process.env.XDG_SESSION_TYPE !== 'wayland')) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-shortcuts-'));
  const sidekick = fileURLToPath(new URL('../sidekick.mjs', import.meta.url));
  const child = spawn(process.execPath, [sidekick], { env: { ...process.env, HOME: home, USERPROFILE: home, JARVIS_DATA_DIR: path.join(home, 'data'), JARVIS_HANDS: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  const out = [], waiters = [];
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      out.push(m);
      for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
    }
  });
  const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
  const next = (pred, what, from = out.length) => {
    const hit = out.slice(from).find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error(`timeout waiting for ${what}`)), 15000);
      waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
    });
  };
  try {
    await next((m) => m.type === 'keybinds', 'initial keybinds', 0);
    let from = out.length;
    send({ type: 'panel_open' });
    await next((m) => m.type === 'probe_hotkeys', 'probe_hotkeys on panel_open', from);
    send({ type: 'free_hotkeys', free: { write: ['Alt+Space', 'F9'], snap: ['F10'] } });

    from = out.length;
    send({ type: 'menu', id: 'shortcut:write:Alt+Space' });
    const k1 = await next((m) => m.type === 'keybinds' && m.write === 'Alt+Space', 'write updated', from);
    assert.equal(k1.write, 'Alt+Space');

    from = out.length;
    send({ type: 'menu', id: 'shortcut:snap:Control+Shift+KeyA' });
    await next((m) => m.type === 'keybinds' && m.snap === 'Control+Shift+KeyA', 'snap attempted', from);

    from = out.length;
    send({ type: 'keybind_error', which: 'snap', accel: 'Control+Shift+KeyA', reason: 'external_app', error: 'taken', suggestions: ['F10', 'Alt+KeyX'] });
    const restored = await next((m) => m.type === 'keybinds', 'keybinds restored for snap only', from);
    assert.equal(restored.write, 'Alt+Space', 'other customized slot is preserved');
    assert.notEqual(restored.snap, 'Control+Shift+KeyA', 'failed snap slot is restored');

    const st = await next((m) => m.type === 'panel' && m.msg?.kind === 'state' && m.msg.state.shortcuts?.keys?.some((k) => k.id === 'snap' && k.conflict), 'panel state with conflict', from);
    const snapSlot = st.msg.state.shortcuts.keys.find((k) => k.id === 'snap');
    assert.equal(snapSlot.conflict.suggestions[0].accel, 'F10');
  } finally {
    child.stdin.end();
    child.kill();
    await new Promise((r) => (child.exitCode != null ? r() : child.once('exit', r)));
    fs.rmSync(home, { recursive: true, force: true });
  }
}

console.log('panel pages tests: passed');

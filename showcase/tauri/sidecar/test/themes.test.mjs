import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const side = src('../sidekick.mjs');
const panelJs = src('../../../panel/panel.js');
const hostJs = src('../../../jarvis/host.js');
const themeSrc = src('../../../jarvis/theme.js');

// Load theme.js into a minimal fake browser DOM so we can exercise setTheme, CSS vars and listeners.
const cssProps = new Map();
const rootEl = { dataset: {}, style: { setProperty: (k, v) => cssProps.set(k, v) } };
globalThis.document = {
  documentElement: rootEl,
  createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 40 }) }) }),
};
globalThis.window = { Jarvis: {} };
new Function(themeSrc)();

const J = window.Jarvis;
assert.equal(J.DEFAULT_THEME, 'teal', 'Teal is the default theme');
assert.ok(Array.isArray(J.THEMES) && J.THEMES.length >= 5, 'multiple curated presets are available');
assert.equal(J.THEMES[0].id, 'teal', 'Teal comes first');

// Sidecar THEMES list matches theme.js presets one-for-one.
const sideBlock = side.slice(side.indexOf('const THEMES = ['), side.indexOf('];', side.indexOf('const THEMES = [')));
const sideThemes = [...sideBlock.matchAll(/\['(\w+)', '([^']+)'\]/g)].map((m) => [m[1], m[2]]);
assert.deepEqual(sideThemes, J.THEMES.map((t) => [t.id, t.label]), 'sidecar THEMES matches showcase/jarvis/theme.js');
assert.match(side, /const DEFAULT_THEME = 'teal';/);
assert.match(side, /if \(!THEMES\.some\(\(\[id\]\) => id === config\.theme\)\) config\.theme = DEFAULT_THEME;/, 'unknown saved theme falls back to teal');
assert.match(side, /else if \(id\.startsWith\('theme:'\)\) setTheme\(id\.slice\(6\)\);/, 'panel theme action is wired');
assert.match(side, /ui\(\{ kind: 'theme', theme: themeNow\(\) \}\);/, 'ui_ready sends the active theme');

// The listening pill beside the cursor is native (voice/wave.swift): the sidecar sends it the theme's colours.
const pill = new Function(`return ${side.match(/const PILL_COLORS = (\{[\s\S]*?\n\});/)[1]}`)();
assert.deepEqual(pill, Object.fromEntries(J.THEMES.map((t) => [t.id, [t.ACC, t.css['--line-hot'], t.bg]])), 'PILL_COLORS matches theme.js');
assert.match(side, /type: 'pill', on: notchMode\(\) === 'off', colors: PILL_COLORS\[themeNow\(\)\]/);
assert.match(src('../../src-tauri/src/main.rs'), /"cmd": "pill"[^\n]*"colors": msg\.get\("colors"\)/, 'the shell passes the colours on');
assert.match(src('../../src-tauri/voice/wave.swift'), /accent = rgb\(0x78ffe2\), line = rgb\(0x4fbfa9\), glass = rgb\(0x051214/, 'teal until told');
// The notch capsule keeps its own softer text colours (teal looks as it did before themes).
assert.equal(J.themes.teal.css['--text'], '#dcfff6');
assert.equal(J.themes.teal.css['--text-rgb'], '220, 255, 246');

// Every preset has a valid 5-level RGB LED palette and required CSS/canvas tokens.
for (const t of J.THEMES) {
  assert.equal(t.pal.length, 5, `${t.id}: 5 LED levels`);
  assert.equal(t.led.length, 5, `${t.id}: 5 hex LED levels`);
  for (const rgb of t.pal) {
    assert.equal(rgb.length, 3, `${t.id}: RGB triple`);
    for (const c of rgb) assert.ok(Number.isInteger(c) && c >= 0 && c <= 255, `${t.id}: valid RGB channel`);
  }
  for (const k of ['--bg', '--panel', '--ink', '--ink-2', '--ink-3', '--accent', '--accent-hi', '--accent-lo', '--accent-ink', '--line', '--line-hi', '--line-hot', '--accent-rgb', '--dot-rgb', '--chevron']) {
    assert.ok(typeof t.css[k] === 'string' && t.css[k].length > 0, `${t.id}: css ${k}`);
  }
}

// Switching themes updates CSS custom properties, Jarvis.theme in place, and notifies subscribers.
let notified = null;
const off = J.onTheme((t) => { notified = t.id; });
const gold = J.setTheme('gold');
assert.equal(gold.id, 'gold');
assert.equal(J.theme.id, 'gold');
assert.equal(notified, 'gold');
assert.equal(rootEl.dataset.theme, 'gold');
assert.equal(cssProps.get('--accent'), gold.ACC);
assert.equal(cssProps.get('--bg'), gold.bg);

// Unknown theme IDs fall back cleanly to teal.
const fallback = J.setTheme('nonexistent');
assert.equal(fallback.id, 'teal');
assert.equal(J.theme.id, 'teal');
assert.equal(rootEl.dataset.theme, 'teal');
off();

// glass.js exposes live theme-backed getters and minis.js refreshes SVG icons on theme change.
new Function(src('../../../jarvis/glass.js'))();
new Function(src('../../../jarvis/minis.js'))();
J.setTheme('teal');
assert.equal(J.glass.ACC, '#78ffe2');
const tealIcon = J.minis.icon('doc');
assert.ok(tealIcon.includes('#78ffe2'), 'teal file icon uses teal accent');
J.setTheme('crimson');
assert.equal(J.glass.ACC, J.themes.crimson.ACC, 'glass.ACC reflects crimson');
const crimsonIcon = J.minis.icon('doc');
assert.ok(crimsonIcon.includes(J.themes.crimson.ACC), 'file icon regenerates in crimson');
assert.notEqual(crimsonIcon, tealIcon);
J.setTheme('teal');

// HTML pages load theme.js before dependent scripts.
for (const [file, before] of [
  ['../../../desktop.html', 'jarvis/glass.js'],
  ['../../../panel/index.html', 'panel.js'],
  ['../../../onboarding/index.html', 'onboarding.js'],
]) {
  const html = src(file);
  const atTheme = html.indexOf('jarvis/theme.js'), atNext = html.indexOf(before);
  assert.ok(atTheme > 0 && atTheme < atNext, `${file} loads jarvis/theme.js before ${before}`);
}

// 10-dither.js setPalette mutates PAL in place so plugins holding PAL[i] stay synced.
const kitSrc = src('../../../jarvis/10-dither.js');
assert.match(kitSrc, /const PAL = o\.pal\.map\(\(c\) => c\.slice\(\)\)/, 'ditherKit clones palette per instance');
assert.match(kitSrc, /setPalette\(pal\)/, 'ditherKit exposes setPalette');
assert.match(kitSrc, /PAL\[i\]\[0\] = pal\[i\]\[0\]/, 'setPalette mutates RGB tuples in place');

// Appearance page has Look, Size and Theme tabs, and host.js handles theme messages.
assert.match(panelJs, /const tabs = \[\['look', 'Look'\], \['size', 'Size'\], \['theme', 'Theme'\]\]/);
assert.match(panelJs, /function themeTiles\(\)/);
assert.match(hostJs, /if \(m\.kind === 'theme'\)/);
assert.match(hostJs, /setPalette\?\.\(th\.pal\)/);

console.log('themes tests: passed');

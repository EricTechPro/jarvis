// Both styles draw every look at every size without throwing: Pixel writes the LED grid, Clean draws paths on the canvas.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = (f) => readFileSync(fileURLToPath(new URL(`../../../jarvis/${f}`, import.meta.url)), 'utf8');
let paths = 0;
// A canvas context that accepts every call and counts the vector fills and strokes.
const context = () => new Proxy({}, {
  get(t, k) {
    if (k in t) return t[k];
    if (k === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
    if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
    if (k === 'measureText') return () => ({ width: 0 });
    if (k === 'getImageData') return (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
    return () => { if (k === 'fill' || k === 'stroke') paths++; };
  },
  set(t, k, v) { t[k] = v; return true; },
});
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.addEventListener = () => {};
globalThis.devicePixelRatio = 2;
globalThis.requestAnimationFrame = () => 0;
globalThis.window = { matchMedia: globalThis.matchMedia };
globalThis.document = { documentElement: { dataset: {}, addEventListener() {} }, addEventListener() {}, hidden: false, createElement: () => ({ width: 0, height: 0, getContext: context, toDataURL: () => 'data:image/png;base64,' }) };
globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
for (const f of ['core.js', 'jarvis.js', 'people.js', '10-dither.js']) {
  new Function('Jarvis', src(f))(globalThis.window.Jarvis);
  if (f === 'core.js') globalThis.Jarvis = globalThis.window.Jarvis;
}
const J = window.Jarvis;
const env = { w: 208, h: 152, dpr: 2, t: 0, unit: 340, transparent: true, spawn: { x: 104, y: 84 }, safe: {}, mouse: { x: 0, y: 0, inside: true, active: true }, sleepy: 0, reduced: false };
const kit = J.ditherKit({ id: 'panel', label: 'Panel', pal: [[4, 16, 18], [14, 92, 96], [40, 196, 184], [120, 255, 226], [230, 255, 250]], matrix: true, pixel: 1.3 }).create(env);
kit.resize(env);
kit.appear('crt', 104, 84);
const ctx = context();
const frames = (n) => { for (let i = 0; i < n; i++) { env.t += 1 / 30; kit.update(1 / 30, env); kit.draw(ctx, env); } };
for (const look of ['jarvis', 'classic', 'glayos', 'ultren', 'anime', 'sarah', 'adrian', 'rita']) {
  for (const form of ['default', 'small', 'cursor']) {
    kit.setLook(look); kit.setForm(form);
    for (const style of ['pixel', 'clean', 'pixel']) {
      J.setStyle(style);
      assert.equal(document.documentElement.dataset.ui, style);
      frames(3);
      paths = 0; frames(2);
      if (style === 'clean') assert.ok(paths > 2, `${look} ${form} draws paths in clean`);
    }
  }
}
console.log('style tests: passed');

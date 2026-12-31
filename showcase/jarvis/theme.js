// Colour themes shared by the desktop overlay, the settings panel and the setup guide.
// Each preset defines a 5-level LED palette (from dark background to hot highlight) plus CSS and canvas tokens.
// Applying a theme updates :root custom properties, refreshes Jarvis.theme in place, and notifies listeners
// (the live LED renderers, pixel icons, sidebar and notch).
(() => {
  const R = (window.Jarvis ??= {});
  const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const rgb2hex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, k) => {
    const A = hex2rgb(a), B = hex2rgb(b);
    return rgb2hex(A.map((v, i) => v + (B[i] - v) * k));
  };
  const chevron = (ink2) => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' shape-rendering='crispEdges'%3E%3Cpath d='M0 0h2v2H0zM2 2h2v2H2zM4 4h2v2H4zM6 2h2v2H6zM8 0h2v2H8z' fill='%23${ink2.slice(1)}'/%3E%3C/svg%3E")`;

  function build(spec) {
    const { id, label, tip, pal, bg, panel, ink, ink2, ink3, accent, accentHi, accentLo, accentInk, line, lineHi, lineHot } = spec;
    const led = pal.map(rgb2hex);
    const accRgb = hex2rgb(accent);
    const midRgb = pal[2];
    const bgRgb = hex2rgb(bg);
    const edgeRgb = hex2rgb(accentInk);
    const dotRgb = spec.dotRgb ?? [Math.round((midRgb[0] + accRgb[0]) * 0.5), Math.round((midRgb[1] + accRgb[1]) * 0.5), Math.round((midRgb[2] + accRgb[2]) * 0.5)];
    const auraRgb = spec.auraRgb ?? midRgb;
    const glassRgb = spec.glassRgb ?? bgRgb.map((v, i) => Math.min(255, Math.round(v * 0.9 + pal[1][i] * 0.12)));
    const text = spec.text ?? mix(ink, accent, 0.14);
    const muted = spec.muted ?? mix(led[1], led[2], 0.45);
    const css = {
      '--bg': bg,
      '--panel': panel,
      '--ink': ink,
      '--ink-2': ink2,
      '--ink-3': ink3,
      '--accent': accent,
      '--accent-hi': accentHi,
      '--accent-lo': accentLo,
      '--accent-ink': accentInk,
      '--line': line,
      '--line-hi': lineHi,
      '--line-hot': lineHot,
      '--surface-dim': spec.surfaceDim ?? mix(bg, panel, 0.5),
      '--surface-deep': spec.surfaceDeep ?? mix(bg, '#000000', 0.4),
      '--surface-active': spec.surfaceActive ?? mix(panel, line, 0.42),
      '--surface-hover': spec.surfaceHover ?? mix(panel, line, 0.32),
      '--surface-press': spec.surfacePress ?? mix(panel, line, 0.52),
      '--surface-track': spec.surfaceTrack ?? mix(panel, line, 0.24),
      '--surface-on': spec.surfaceOn ?? mix(panel, lineHi, 0.34),
      '--surface-cap': spec.surfaceCap ?? mix(panel, line, 0.38),
      '--surface-tip': spec.surfaceTip ?? mix(panel, line, 0.14),
      '--surface-quip': spec.surfaceQuip ?? mix(bg, panel, 0.7),
      '--led-off': spec.ledOff ?? mix(panel, line, 0.72),
      '--step-off': spec.stepOff ?? mix(panel, line, 0.48),
      '--step-done': spec.stepDone ?? mix(lineHi, accent, 0.35),
      '--sel-bg': spec.selBg ?? mix(line, lineHi, 0.65),
      '--chip-hover': spec.chipHover ?? mix(panel, lineHi, 0.35),
      '--chip-active': spec.chipActive ?? mix(panel, lineHi, 0.48),
      '--btn-disabled-bg': spec.btnDisabledBg ?? mix(panel, line, 0.55),
      '--btn-disabled-ink': spec.btnDisabledInk ?? mix(ink3, bg, 0.14),
      '--text': text,
      '--text-rgb': hex2rgb(text).join(', '),
      '--accent-rgb': accRgb.join(', '),
      '--dot-rgb': dotRgb.join(', '),
      '--aura-rgb': auraRgb.join(', '),
      '--bg-rgb': bgRgb.join(', '),
      '--edge-rgb': edgeRgb.join(', '),
      '--chevron': chevron(ink2),
    };
    return {
      id,
      label,
      tip,
      pal: pal.map((c) => c.slice()),
      led,
      bg,
      panel,
      ink,
      ink2,
      ink3,
      ACC: accent,
      ACC_HI: accentHi,
      ACC_LO: accentLo,
      HOT: led[4],
      MID: led[2],
      DEEP: led[1],
      EDGE: `rgba(${edgeRgb.join(',')},0.6)`,
      EDGE_SOFT: `rgba(${edgeRgb.join(',')},0.25)`,
      EDGE_BAR: `rgba(${edgeRgb.join(',')},0.3)`,
      GLASS: `rgba(${glassRgb.join(',')},0.94)`,
      GLASS_SOLID: `rgba(${bgRgb.join(',')},0.97)`,
      SIDEBAR_RGB: glassRgb.join(','),
      ACC_RGB: accRgb.join(','),
      DEEP_RGB: pal[1].join(','),
      TEXT: text,
      DIM: ink3,
      INK_DARK: accentInk,
      MUTED: muted,
      CORAL: '#ff8a7a',
      NOTE: '#e9a196',
      css,
    };
  }

  const PRESETS = [
    build({
      id: 'teal',
      label: 'Teal',
      tip: 'The classic Jarvis teal LED glow.',
      pal: [[4, 16, 18], [14, 92, 96], [40, 196, 184], [120, 255, 226], [230, 255, 250]],
      bg: '#051214', panel: '#071a1c', ink: '#e8fffa', ink2: '#b4d8d1', ink3: '#8ab8b0',
      accent: '#78ffe2', accentHi: '#a8ffed', accentLo: '#5ce6c9', accentInk: '#032722',
      line: '#1d4a48', lineHi: '#2f7c74', lineHot: '#4fbfa9',
      dotRgb: [80, 210, 190], auraRgb: [40, 170, 150], glassRgb: [6, 22, 24],
      text: '#dcfff6', muted: '#3f8f88',
      surfaceDim: '#061719', surfaceDeep: '#030c0d', surfaceActive: '#0a2a28', surfaceHover: '#0d2a2a',
      surfacePress: '#12302e', surfaceTrack: '#0b2224', surfaceOn: '#0e3a36', surfaceCap: '#0c2a2c',
      surfaceTip: '#08201f', surfaceQuip: '#04191b', ledOff: '#1e3f3d', stepOff: '#14302f',
      stepDone: '#2fae9b', selBg: '#1f5f58', chipHover: '#12393a', chipActive: '#164446',
      btnDisabledBg: '#1c3634', btnDisabledInk: '#7f9f9a',
    }),
    build({
      id: 'gold',
      label: 'Stark Gold',
      tip: 'Warm amber-gold hologram glow.',
      pal: [[20, 14, 4], [108, 68, 12], [214, 152, 36], [255, 210, 92], [255, 248, 222]],
      bg: '#140e04', panel: '#1c1406', ink: '#fff8e6', ink2: '#dfd0ae', ink3: '#b8a47c',
      accent: '#ffd25c', accentHi: '#ffe494', accentLo: '#e5b53d', accentInk: '#2a1b02',
      line: '#4d3816', lineHi: '#825e24', lineHot: '#c99438',
    }),
    build({
      id: 'blue',
      label: 'Arc Blue',
      tip: 'Electric ice-blue reactor HUD.',
      pal: [[5, 12, 22], [18, 66, 124], [52, 148, 232], [120, 208, 255], [232, 248, 255]],
      bg: '#050c16', panel: '#081322', ink: '#ebf7ff', ink2: '#b3d2e8', ink3: '#82a9c7',
      accent: '#78d0ff', accentHi: '#ace2ff', accentLo: '#4fb8f0', accentInk: '#041f36',
      line: '#1a3b5e', lineHi: '#2b6399', lineHot: '#4e9ce0',
    }),
    build({
      id: 'crimson',
      label: 'Crimson',
      tip: 'Tactical red LED glow.',
      pal: [[22, 6, 8], [112, 24, 34], [214, 64, 78], [255, 126, 134], [255, 234, 236]],
      bg: '#160608', panel: '#20090c', ink: '#ffecee', ink2: '#e2b6ba', ink3: '#ba868c',
      accent: '#ff7e86', accentHi: '#ffadb2', accentLo: '#e65c66', accentInk: '#30060a',
      line: '#571b22', lineHi: '#8f2d38', lineHot: '#d4505e',
    }),
    build({
      id: 'green',
      label: 'Phosphor',
      tip: 'Classic green CRT terminal phosphor.',
      pal: [[5, 18, 8], [20, 96, 36], [56, 198, 88], [134, 255, 152], [234, 255, 236]],
      bg: '#051208', panel: '#081c0c', ink: '#ecffee', ink2: '#b4deb9', ink3: '#84b88b',
      accent: '#86ff98', accentHi: '#b8ffc2', accentLo: '#5ce072', accentInk: '#04290b',
      line: '#1c4d24', lineHi: '#2e803c', lineHot: '#50bf64',
    }),
    build({
      id: 'violet',
      label: 'Violet',
      tip: 'Neon lilac and ultraviolet glow.',
      pal: [[14, 8, 24], [74, 38, 126], [150, 94, 224], [202, 158, 255], [244, 234, 255]],
      bg: '#0e0818', panel: '#150c24', ink: '#f5edff', ink2: '#cec0e6', ink3: '#a390c4',
      accent: '#ca9eff', accentHi: '#e0c4ff', accentLo: '#ad7ae8', accentInk: '#1d0838',
      line: '#3d2461', lineHi: '#653c9e', lineHot: '#9c6be0',
    }),
    build({
      id: 'mono',
      label: 'Mono',
      tip: 'Clean monochrome silver and white.',
      pal: [[12, 13, 15], [64, 68, 74], [148, 154, 164], [224, 229, 236], [250, 252, 255]],
      bg: '#0c0d0f', panel: '#131518', ink: '#f4f6f8', ink2: '#c2c8d0', ink3: '#9098a3',
      accent: '#e0e5ec', accentHi: '#ffffff', accentLo: '#bcc3cd', accentInk: '#111317',
      line: '#343840', lineHi: '#585f6b', lineHot: '#9aa2b0',
    }),
  ];

  const BY_ID = Object.fromEntries(PRESETS.map((t) => [t.id, t]));
  const DEFAULT_THEME = 'teal';
  const listeners = new Set();
  const active = { ...BY_ID[DEFAULT_THEME] };

  function applyCss(t) {
    if (typeof document === 'undefined' || !document.documentElement) return;
    const s = document.documentElement.style;
    for (const [k, v] of Object.entries(t.css)) s.setProperty(k, v);
    document.documentElement.dataset.theme = t.id;
  }

  function setTheme(id) {
    const next = BY_ID[id] ?? BY_ID[DEFAULT_THEME];
    const changed = active.id !== next.id;
    Object.assign(active, next);
    applyCss(next);
    if (changed) for (const fn of listeners) try { fn(active); } catch {}
    return active;
  }

  function onTheme(fn) {
    if (typeof fn === 'function') listeners.add(fn);
    return () => listeners.delete(fn);
  }

  applyCss(active);

  R.DEFAULT_THEME = DEFAULT_THEME;
  R.THEMES = PRESETS;
  R.themes = BY_ID;
  R.theme = active;
  R.setTheme = setTheme;
  R.onTheme = onTheme;
})();

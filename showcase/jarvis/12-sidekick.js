// The chosen sidekick: the LED matrix dither blob, without the drips, with the agent layer on top.
Rox.register(Rox.ditherKit({
  id: 'sidekick', label: 'Sidekick', matrix: true, pixel: 1.3, glow: 0.55, speed: 80,
  pal: [[18, 5, 4], [96, 16, 14], [196, 40, 41], [255, 68, 74], [255, 230, 231]],
  plugin: (kit) => Rox.agentPlugin?.(kit) ?? null,
}));

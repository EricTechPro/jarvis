# Security policy

Jarvis reads your AI provider API keys and OAuth tokens from your machine (`~/.gg/auth.json`) and runs a
local agent that can take screenshots, read windows and read files, and, if you turn
them on, click and type in other apps, write files and run commands. Security reports are taken seriously.

## Content security policy and bundled pages

Jarvis ships all three pages with the app. In `showcase/tauri/src-tauri/src/main.rs`,
`WebviewUrl::App` loads `desktop.html` for the overlay, `panel/index.html` for the panel and
`onboarding/index.html` for setup and chat (`?mode=chat`). `showcase/tauri/build.sh` copies the
pages and their scripts into `dist/`, the `frontendDist` in `showcase/tauri/src-tauri/tauri.conf.json`.

- `csp: null` leaves Content Security Policy off. The desktop page runs inline startup scripts,
  and `showcase/jarvis/agent-panel.js` adds styles at runtime. A policy that blocks inline code
  would need to account for both. Bundling the pages alone does not protect against script injection.
- `withGlobalTauri: true` exposes `window.__TAURI__` so the pages can call Rust commands without
  a JavaScript bundler. See `showcase/jarvis/host.js`, `showcase/panel/panel.js` and
  `showcase/onboarding/onboarding.js` for calls to `core.invoke`.
- `macOSPrivateApi: true` used to enable the transparent backgrounds that the overlay and panel
  request in `main.rs`. [Tauri 2.12.1 and later](https://v2.tauri.app/reference/config/#macosprivateapi)
  enable this API by default, so the setting has no effect in the version Jarvis uses.

For model replies and web results, `showcase/jarvis/markdown.js` parses Markdown into blocks and
spans. It accepts only HTTP, HTTPS and mailto links. `showcase/jarvis/agent-panel.js` builds DOM
elements for the research card and inserts strings as text nodes with `append()` or `textContent`.
For speech bubbles, `showcase/jarvis/agent.js` uses `flat()` to separate text from formatting and
draws the characters on a canvas. Neither path interprets the text as HTML.

## Supported versions

Only the latest release gets security fixes: [latest GitHub release](https://github.com/EricTechPro/jarvis/releases/latest).

## Reporting a vulnerability

Please **do not open a public issue**. Report privately through [GitHub security advisories](https://github.com/EricTechPro/jarvis/security/advisories/new).

Include:

- what an attacker can do, and what they need first (e.g. "a malicious web page", "a file the user opens", "local access")
- steps to reproduce, or a proof of concept
- affected version and OS

You'll get an acknowledgement within 7 days. Once a fix ships, the advisory will be published with credit to you unless you'd rather stay anonymous.

## In scope

- the agent sidecar and its tools: file access, commands, screenshots, app control
- the safety switches for writing files and running commands
- the Tauri shell and its commands
- the macOS helpers (voice and hands)
- memory, settings and session files in `~/Jarvis/Data/`

## Out of scope

- an AI model choosing to do something you asked for or that your settings allow
- attacks that need an already-compromised user account or machine

# Security policy

Jarvis reads your AI provider API keys and OAuth tokens from your machine (`~/.gg/auth.json`) and runs a
local agent that can take screenshots, read windows and read files, and, if you turn
them on, click and type in other apps, write files and run commands. Security reports are taken seriously.

## Content security policy and bundled pages

The Tauri config in `showcase/tauri/src-tauri/tauri.conf.json` sets three options that are worth
explaining to anyone auditing Jarvis:

- **`"csp": null`** — the content security policy is off. Every window loads only a local page
  bundled with the app (see below), never a remote URL, so there is no outside origin for a CSP to
  fence off. The pages also rely on inline `<style>` / `<script>` bootstrap snippets (e.g.
  `showcase/desktop.html`, `showcase/onboarding/index.html`) and on styles injected at runtime
  (`showcase/jarvis/agent-panel.js`), which a strict CSP would block.
- **`withGlobalTauri: true`** — exposes `window.__TAURI__` to the pages. The bundled pages are plain
  `<script>`-loaded files with no bundler or `@tauri-apps/api` imports, so they reach the Tauri
  commands directly through `window.__TAURI__?.core?.invoke` (e.g. `showcase/jarvis/host.js`,
  `showcase/panel/panel.js`, `showcase/onboarding/onboarding.js`). Only the local pages shipped with
  the app get this global.
- **`macOSPrivateApi: true`** — needed on macOS because the Rust side calls Objective-C and
  CoreGraphics APIs through `objc2` / `msg_send!` and `CGWindowListCopyWindowInfo` for the floating
  window's always-on-top, fullscreen, tray and frontmost-app behaviour
  (`showcase/tauri/src-tauri/src/fullscreen.rs` and `showcase/tauri/src-tauri/src/main.rs`).

**Which pages the windows load, and what proves they ship with the app.**
`showcase/tauri/src-tauri/src/main.rs` builds every window with `WebviewUrl::App`, loading
`desktop.html`, `panel/index.html` and `onboarding/index.html` (sometimes
`onboarding/index.html?mode=chat`). No window loads a remote address. `showcase/tauri/build.sh`
copies `../desktop.html` and the `../jarvis`, `../onboarding` and `../panel` folders into `dist/`,
which `tauri.conf.json` sets as `frontendDist` — so all three pages, and every script they load, are
bundled into the app and served from its own resources.

**How text from models and the web reaches the UI.**
Model replies and web-sourced text are parsed by `showcase/jarvis/markdown.js`, a pure (DOM-free)
function module that turns markdown into token spans and blocks and only allows `http(s):` and
`mailto:` links (`SAFE_LINK`). The research card in `showcase/jarvis/agent-panel.js` renders those
tokens with `document.createElement`, `textContent` and plain text nodes — never `innerHTML` or HTML
parsing. Speech bubbles in `showcase/jarvis/agent.js` use `markdown.js`'s `flat()` to strip markers
and draw characters on canvas, with no HTML at all. Elsewhere in `showcase/`, dynamic text goes
through `textContent` / `createTextNode` (e.g. `showcase/panel/panel.js`,
`showcase/onboarding/onboarding.js`); the handful of `innerHTML` writes are fixed SVG or icon
constants and one static onboarding hint with `<b>` tags — none carry model or web text.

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

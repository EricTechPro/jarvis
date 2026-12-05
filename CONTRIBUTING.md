# Contributing

Thanks for helping out. Bug reports, ideas and pull requests are all welcome.

## Setup

With Rust, Node.js 22+, the Tauri 2 CLI (`cargo install tauri-cli --version "^2" --locked`), the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) and, on macOS,
the Xcode Command Line Tools installed:

```bash
git clone https://github.com/EricTechPro/jarvis.git
cd jarvis/showcase/tauri
(cd sidecar && npm ci && npm test)
./build.sh dev        # debug build
./build.sh            # release bundle for this OS
```

On Windows, run these in **PowerShell 5.1 or later** from `showcase/tauri`:

```powershell
cd sidecar
npm ci
npm test
cd ..
.\build.ps1 dev        # debug build
.\build.ps1            # release installer
```

`build.ps1` prepares the web files, sidecar, bundled Node.js runtime and Windows helpers without requiring Git Bash.

## Before you open a pull request

- Run `npm test` in `showcase/tauri/sidecar`.
- Run `shellcheck` on any shell script you changed.
- Write commit subjects and the pull request title as `<emoji> [type] scope: subject` (see the Commits section of
  [AGENTS.md](AGENTS.md)); `git config core.hooksPath .githooks` checks them for you.
- Keep CI (`.github/workflows/ci.yml`) green.
- Keep pull requests small and focused on one thing.

## The safety rule

Every tool that touches files, commands, URLs or other apps goes through
`showcase/tauri/sidecar/safety.mjs`. Add a test case in `showcase/tauri/sidecar/test/safety.test.mjs` with
every rule change.

## Security problems

Please don't open a public issue. Report them as described in [SECURITY.md](SECURITY.md).

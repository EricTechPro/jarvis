# Shell QA for #117, round 2

Tested the code at `6b6a27b` on macOS. R1 passed. The delayed first write kept the second write and the following read queued. Replies came back on, off, off. In a separate burst, all 1,000 on/off pairs returned the expected setting after each write and read.

| Check | Unit | Component | End to end |
|---|---|---|---|
| AC1 | `sidecar.rs:130,138` and v1 `check.py:71` cover retries at 1, 3 and 10 seconds, the fourth crash and ages 299, 300 and 301 seconds. | v1 `check.py:62–68` keeps input 3 through exits 2 and 1. Exit 3 clears it. | No native restart. |
| AC2 | v1 `check.py:85` reads JSON after a diagnostic. | v1 `check.py:76–84` checks the error response, elapsed time and disappearance of both child PIDs. | No real microphone prompt. |
| AC3 | No separate parser. | v1 `check.py:31` compares Cargo arguments for dev, default, release with a target and a leading target. All four kept the lock flag and both target cases kept the triple. | Cargo was a stand-in. No release ran. |
| AC4 | No application unit. | No application component. | Review must verify Ubuntu, macOS, Windows and title on the final head and copy the author of `995210f` (darthvader-htb) into the squash trailers. |
| R1 | `main.rs:1703` pauses the first write and checks the replies and final value. | `login.py:24–35` compiles the Windows/Linux dispatch and worker with in-memory settings and checks 4,000 replies. | No OS login setting changed. |

In a scratch copy, turning a status read into an off request made the burst test fail on the first read. It expected `(None, true)` and received `(Some(false), false)`. The unchanged dispatch passed.

Run both scripts from the repository root with a scratch home and data directory, Rust and cached serde_json dependencies.

```sh
python3 docs/super-board/runs/issue-117-qa-v1/check.py
python3 docs/super-board/runs/issue-117-qa-v2/login.py
```

## Test gaps (not written)

The shell criteria are nonvisual. Chromium could not register its Mach port and WebKit aborted at startup, so no panel screenshots were available at any viewport. The DOM test at `agentpanel.test.mjs:50–53` passed. The live region stayed empty while streaming and received the finished answer. Screen reader playback and the slow redraw path remain untested.

The ordered exit test would miss a generation check moved outside the lock. Both operations are inside the lock at `sidecar.rs:95–99`. Helper spawn failure and malformed output remain untested.

## Results

All seven shell tests and both login tests passed. The permission probe stopped at 15.045 seconds and the prompt at 120.018 seconds. Neither PID remained. The sidecar install, bundle and scratch-home suite passed on macOS. The Windows-only get.ps1 and winopen checks skipped.

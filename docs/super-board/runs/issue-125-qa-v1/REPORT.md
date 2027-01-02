# Large Panel QA · #125

Run `python3 docs/super-board/runs/issue-125-qa-v1/panel.py` from the repository root with Rust installed.
From the sidecar directory, run `npm ci --silent && npm run build && env -u JARVIS_DATA_DIR HOME="$(mktemp -d)" npm test`.

| Criterion | Unit | Component | Desktop end to end |
|---|---|---|---|
| Tray preference | Covered by component | `trayoptions.test.mjs:46–56` passed. The menu started unchecked, the toggle saved true and the restarted sidecar sent true. | Native menu unobserved |
| Placement | `panel.py:50–72` passed | Recorded window calls | Native resize handles unobserved |
| Edge drag | `panel.py:97–104` passed | Recorded focus and hide calls | Native event timing unobserved |
| Merge | Outside the app | Title hook passed. Commit 25f0b34 credits darthvader-htb. | Reviewer checks all four jobs on the final head and includes the author in the squash. |

The probe compiles the Rust decisions from the shell with window calls replaced by recorders.
It supplies the monitor, button state and pointer coordinates directly. It skips the OS event loop and release polling.
Both tests failed against a scratch copy with a 60% fraction and an exclusive left boundary. Both passed on the branch.

| Work area | Before | After |
|---|---|---|
| 1920 × 1080 | Fixed 560 × 560 at (1320, 30) below the test icon | Resizable 1344 × 756 at (288, 162). Reopening after resizing kept 1000 × 620 at (460, 230). |
| 1024 × 768 | Fixed width | 717 × 560 on first open. The minimum height takes precedence over 70%. |
| 375 × 667 | Desktop app outside its normal range | Moving the resized window here limited its width to 359. |

At both 1× and 2×, release 16 units beyond each edge requested focus. At 17 units beyond the right edge it requested hide.
Turning the option off cleared the minimum size and restored immediate dismissal on blur.

## Test gaps (not written)

Chromium could not register its Mach port and WebKit aborted at startup. No screenshots were captured.
The browser preview also lacks the native tray and frame. Check a physical drag, focus changes during rapid reopening,
and native menu accessibility on a desktop. A failed OS resize request and a failed settings write remain untested.

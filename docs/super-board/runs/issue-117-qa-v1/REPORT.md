# Shell QA for #117

The 12 files in 995210f have the same added and removed lines as 63dd248 after excluding the installer and release workflow. The author is darthvader-htb.

| Criterion | Unit | Component | End to end |
|---|---|---|---|
| 1. Restart | sidecar.rs:130,138 checks 1, 3 and 10 seconds, then stops. check.py:71 checks ages 299, 300 and 301 seconds. | check.py:62,65 runs the production cleanup block with a stand-in input slot. Exits 2 and 1 leave generation 3 intact. Exit 3 clears it. | No native desktop restart. |
| 2. Permissions | check.py:85 checks a fast JSON response after a diagnostic line. | check.py:76–84 runs helper_perms with sleeping child processes. Both returned the error response and neither PID remained. | No microphone prompt or real permission changes. |
| 3. Build | No separate argument parser. | check.py:31 compares each argument from build.sh with the expected list. Dev passes build --locked. Default, explicit release and leading --target pass -- --locked. Both target cases keep the option and triple. | Cargo was stubbed. No release ran. |
| 4. Merge | No application unit. | No application component. | Reviewer must verify all three OS jobs and title on the final head and include darthvader-htb in the squash trailers. |

## Regression checks

In scratch copies, unconditional cleanup lost generation 3. One-second deadlines failed both timing checks. The base build script omitted the dev lock flag. Treating --target as a mode dropped the option and failed the argument check.

From the repository root on macOS with the locked serde_json dependencies cached, run `python3 docs/super-board/runs/issue-117-qa-v1/check.py` with an isolated home and data folder. The harness copies the lockfile into a temporary crate and compiles the relevant Rust sections. It does not start Jarvis.

## Test gaps (not written)

- A move of the generation check outside the lock could pass the ordered exit test. The production check and clear currently share the lock at sidecar.rs:95–99.
- A failed helper spawn and malformed output remain untested. The fast case covers a diagnostic followed by valid JSON.
- The shell criteria have no visual state. For the accompanying research panel change, Chromium could not register its Mach port and WebKit aborted before opening a page. No desktop, tablet or mobile captures were possible. The DOM test at agentpanel.test.mjs:50–54 checks that the live region stays empty during streaming and receives the final answer. It does not verify screen reader playback or slow redraws.

## Local results

The sidecar install, bundle and scratch-home test suite completed on macOS. The Windows-only winopen check skipped. All four argument checks and seven Rust tests passed.

~~~text
running 7 tests
test restart_policy::crashes_older_than_five_minutes_are_forgotten ... ok
test restart_policy::three_quick_crashes_are_retried_then_it_gives_up ... ok
test two_late_exits ... ok
test window_boundary ... ok
test fast ... ok
["--perms"] 15.031s
test probe ... ok
test prompt has been running for over 60 seconds
["--request", "mic"] 120.021s
test prompt ... ok
test result: ok. 7 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 120.03s
~~~

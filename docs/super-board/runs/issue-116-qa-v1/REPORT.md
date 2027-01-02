# Overlay QA for #116

Tested the port at 3322c65 with isolated user data. The two new regression checks also passed individually after the mutations below were removed.

| Criterion | Unit or process check | Component check | End to end |
|---|---|---|---|
| 1. Retry | Compiled the two Rust send functions with a stand-in app handle and real child pipes. No pipe and a closed pipe returned false. A writable pipe returned true and received the message plus a newline. | agentpanel.test.mjs:61–90 restores Allow, Stop and refusal, keeps a delivered retry closed and ignores a stale failure. hostclick.test.mjs:59–66 covers true, false and rejection. | Native restart not simulated. |
| 2. Sign-in | errors.test.mjs:85–89 distinguishes “Sign-in cancelled.” from “Can't reach Claude. Check your internet.” | No separate logic in the overlay for these strings. | No live sign-in. |
| 3. Link | hostclick.test.mjs:75–86 passes two links to a real sidecar. FTP gets the web and email restriction. | hostclick.test.mjs:87–90 passes the returned events to the host. A malformed HTTPS link rendered by Markdown reaches the speech handler as “That isn't a valid link.” | No native window. |
| 4. Merge | Check the title and all three OS builds on the final head. | No UI component. | Reviewer must retain darthvader-htb in the squash. |

## What would fail

- Removing the success guard reopened the question after the second refusal. The assertion at agentpanel.test.mjs:90 failed.
- Silencing the host's speech handler left the pipe message intact. The assertion at hostclick.test.mjs:90 failed.
- agentpanel.test.mjs:34–47 covers a partial reply, an empty reply and an empty error message.

## Visual evidence

Playwright could not start either engine. macOS denied Chromium's Mach port registration and WebKit aborted at launch. No desktop, tablet or mobile screenshots were captured. The component checks above verify state and speech dispatch. They do not verify layout or focus.

From the sidecar directory, run each command with an isolated home and data directory.

```sh
node test/agentpanel.test.mjs
node test/errors.test.mjs
node test/hostclick.test.mjs
```

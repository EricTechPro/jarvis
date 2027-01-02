# Reply error checks for #146

With the same Google error and provider name, main (7f5a6d0) returned E20,
known=false and no destination. The port (ddc40f6) returned E2B, known=true
and the Model destination. The line reads “The key for Google doesn't work.
Paste it again.”

| Check | Unit evidence in sidecar/test/errors.test.mjs | Independent result |
|---|---|---|
| Rejected key | 138–143 | A nested API_KEY_INVALID and mixed-case “api KEY not valid.” also returned E2B. API_KEY_INVALIDATED stayed E20. |
| Sign-in and quota | 90–95, 144–145 | A failed token refresh returned E22. A key rejection citing quota and 429 returned E24. |
| Line length | 7–23, 141 | Google used 48/60 characters. Names of 17, 18 and 19 letters gave lengths of 59, 60 and 48 as the fallback took over. |
| CI and title | GitHub checks on the PR head | Check the latest commit after the evidence push. |

Null, empty and 3,000-character unrelated input stayed E20. The tests exercise
the sidecar return value directly. There is no component or browser change to
capture. The CI criterion is measured by GitHub.

Run from the repository root with a temporary home for the tests.

```sh
cd showcase/tauri/sidecar && npm ci --silent && npm run build && env -u JARVIS_DATA_DIR HOME="$(mktemp -d)" npm test
```

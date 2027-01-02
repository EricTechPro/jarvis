# Issue 122 · QA round 6

The classifier at `468cf15` blocked all 120 protected reads. Main at `3ba7f83` and the previous QA head each blocked 12. The reference at `26a34b5` blocked 120.

| Check | Evidence |
| --- | --- |
| AC1 · source coverage | Compared all four suites against main and the reference. The branch keeps two stricter expectations and checks the 36 catalog inputs without loading the connector library. See `test/safety.test.mjs:195–218` for Windows paths and `test/skipallow.test.mjs:44–59` for the tool-level refusal and confirmation checks. |
| AC1 · consent | At `test/safety.test.mjs:182–188`, the tests accept 199 and 200 characters or 11 and 12 words, and reject 201 characters or 13 words. Changing each inclusive limit to an exclusive one in isolation failed the corresponding test. Both passed on the branch. |
| AC2 · generated commands | Zero weaker verdicts in 25,920 additional comparisons across five delete verbs, two home formats, two working directory settings, four path prefixes, six folders, six filenames and nine suffixes. The comparison distinguishes asking once from asking every time. |
| AC2 · file access | Zero weaker verdicts in 7,776 direct read, write and open checks. The branch tightened 1,228. All 720 filesystem comparisons held, including linked folders and read-only paths. The shared lookup limit is covered at 999, 1,000 and 1,001 names in `test/safetyspeed.test.mjs:87–91`. |
| AC3 · ordinary file | All 15 single-file forms asked once in both working directory settings. See `test/massloss.test.mjs:10` for the distinction between the two prompt levels. |
| AC4 · merge | The three builds and title passed on the builder commit. Check the new head before merge and retain all co-authors, including darthvader-htb. |

The sidecar build and local safety, mass-loss and timing suites passed with isolated storage. Local probes classified strings only. CI runs the full suite, including the skip-Allow integration test that executes a fixture deletion. There is no UI change to photograph.

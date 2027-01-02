# Issue 122 · QA round 5

The lookup fix at `49d20a2` closes the linked-folder gap. The branch still lacks some source tests required by AC1.

| Check | Observation |
| --- | --- |
| AC1 · source parity | In the 120 read checks from `26a34b5` at `test/safety.test.mjs:189–192`, the source blocked all 120. Both main and the PR failed to block 108. The PR also omits source tests for confirmation wording, file opening and connections. |
| AC2 · filesystem comparison | Across 720 lookups using temporary files, folder links and read-only folders, zero verdicts were weaker than main at `28f1e8d`. The previous round found 66. |
| AC2 · shared lookup limit | Two separate lookups totaling 999 or 1,000 names stayed safe in an empty fixture. At 1,001 names the parent asked and the fix blocked. The new assertions in `test/safetyspeed.test.mjs:87–91` cover both sides of the boundary. |
| AC3 · single project file | All 30 classifications asked once across two working directory settings and 15 POSIX and Windows forms. See also `test/safety.test.mjs:821` and `test/massloss.test.mjs:10`. |
| AC4 · merge | Recheck the three builds and title after the test commit. Preserve the original co-authors at squash. |

These checks cover the sidecar classifier. There is no UI change to photograph. The skip-Allow integration test removed temporary fixture files during corpus collection. The separate full-suite run was interrupted to avoid repeating that step.

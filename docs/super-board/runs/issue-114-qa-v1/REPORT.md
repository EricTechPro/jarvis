# QA for #114

The sidecar at `70eab4c` installed with `npm ci` and bundled with `npm run build` on Node.js 26.10.0. The sidecar suite passed with a scratch HOME. The Windows-only winopen check skipped on macOS. The dependency test ran separately because the suite had already enumerated its files.

| Check | Unit | Component | End to end |
| --- | --- | --- | --- |
| AC1 | `dependencies.test.mjs:9–13` checks matching exact versions. `claudecode.test.mjs:211` checks SDK compatibility. | Clean install and bundle passed with all four gg packages at 6.0.0 and SDK 0.3.329. | No live chat required for package installation. |
| AC2 | `dependencies.test.mjs:16–20` checks the registry and digest format. | All 381 resolved entries used registry.npmjs.org and SHA-512. npm installed the locked tree. | No user action involved. |
| AC3 | `providers.test.mjs:13` checks the card IDs. Lines 26–34 check storage mapping. | Both buttons selected the corresponding key field in the onboarding DOM. | No live keys submitted. |
| AC4 | GitHub and squash checks run outside the test suite. | The source commit credits darthvader-htb. | Reviewer must check all three builds and the title on the final head and keep that credit in the squash. |

## Regression checks

In isolated copies, changing gg-ai to 5.108.0, changing the registry to mirror.invalid and removing integrity fields each failed the new test. The unchanged files passed. The checks allow a future coordinated upgrade.

## Onboarding

The base offered only `glm`. The new list includes `glm-coding` and `glm`. With neither key, either key alone and both keys present, the connected IDs matched the saved IDs. Both cards link to the Z.AI key page.

Chromium could not register its macOS process port and WebKit aborted at launch. No viewport screenshots were available. The following trace uses the guide's actual scripts in jsdom with the sidecar's key cards, simulated host messages and canvas drawing disabled. Each click set the selected button's pressed state and revealed the key field.

```text
Z.AI API selected: Paste your Z.AI API API key
GLM Coding selected: Paste your GLM Coding API key
```

The pay-per-token prompt repeats “API” because the new provider label already ends in “API”. The selection works. Visual fit and live provider authentication remain untested.

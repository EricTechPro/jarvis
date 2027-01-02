# GLM key selection in onboarding, round 2

At `6f88649`, switching from the old provider module to the rebuilt one made the regression test pass. With the old module, `providers.test.mjs:16` received “Z.AI API” where it expected “Z.AI”. The guide appends “API key” to the name.

| Criterion | Unit | Component | End to end |
| --- | --- | --- | --- |
| AC1 | `dependencies.test.mjs:9–13` checks matching versions. `claudecode.test.mjs:211` compares the SDK pin with the Claude manifest. | Both manifests pin the four gg packages to 6.0.0 and the SDK to 0.3.329. Clean install and bundle passed on Node 26.10.0. | No live chat needed to check package installation. |
| AC2 | `dependencies.test.mjs:16–20` checks npm origins and integrity syntax. | All 381 resolved entries used registry.npmjs.org and SHA-512. | No user interaction applies. |
| AC3 | `providers.test.mjs:13–35` checks the IDs, names, links and storage mapping. | Both selections set aria-pressed to true and submitted distinct provider IDs to the simulated host. | No live credentials or remote login. |
| AC4 | CI and squash metadata sit outside the unit suite. | Commit `70eab4c` credits darthvader-htb. | Reviewer must check title and all three OS builds on the final head and preserve the contributor credit in the squash. |

## DOM trace

The probe loaded the guide scripts in jsdom with the sidecar’s key cards and no saved keys. It clicked each card in a fresh guide, checked the field and accessible link, then submitted dummy input to a simulated Tauri host.

| Field | Accessible link | Message | Provider |
| --- | --- | --- | --- |
| Paste your Z.AI API key | Get a Z.AI API key (opens your browser) | ob_apikey | glm |
| Paste your GLM Coding API key | Get a GLM Coding API key (opens your browser) | ob_apikey | glm-coding |

Chromium could not register its macOS process port. WebKit exited with code 134. The trace excludes canvas drawing and cannot verify layout at desktop, tablet or mobile sizes.

## Coverage limits

The regression test catches a repeated suffix in a provider name. A change to the suffix in the guide itself would still need the DOM check. The rebuild changes a fixed label and adds no new validation, persistence, authorization, or error handling.

The full sidecar suite passed on macOS with a scratch HOME. Only the Windows-specific winopen check reported a skip.

# Speech model QA for #173

Tested the downloader from `abe197f` with Node 26 on macOS. The change affects downloads and documentation only. There are no UI states to capture.

| Criterion | Unit | Component or manual check | End to end |
|---|---|---|---|
| Redistribution | N/A | Both cards linked in [the notice](../../../speech-model.md) declare CC BY 4.0. The pinned export writes the tokenizer vocabulary plus the blank token. Sections 2 and 3 allow sharing with attribution. | N/A |
| Staging | N/A | Ran the documented staging command with a fresh data directory. Checked the three files separately with `wc -c` and `shasum -a 256`. | No upload or cutover |
| Current source | `voicemodel.test.mjs:11–13` | Enabling a dummy mirror failed line 12. Restoring the manifest passed. | Staging used the unchanged upstream revision. |
| Recovery | `voicemodel.test.mjs:49–57,77–81,99–105` | The local server resumed at byte 5 after a short mirror response. A second install made zero requests. Two corrupt sources left no ready model. | No desktop UI change |
| CI | N/A | Check title and all three builds on the commit containing this report. | GitHub Actions |

A separate one-byte fixture with one retry returned HTTP 503 three times, then valid data. The mirror and upstream each received two requests. The final file passed verification. The permanent fixtures cover zero retries and interrupted transfers, but do not assert this exact retry sequence.

All 670,479,942 bytes matched the manifest. The rows give the file, byte count and SHA-256.

```text
encoder-model.int8.onnx 652183999 6139d2fa7e1b086097b277c7149725edbab89cc7c7ae64b23c741be4055aff09
decoder_joint-model.int8.onnx 18202004 eea7483ee3d1a30375daedc8ed83e3960c91b098812127a0d99d1c8977667a70
vocab.txt 93939 d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d
```

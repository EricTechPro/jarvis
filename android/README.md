# Nexus Android Companion (D4.8 Foundation)

Shared Kotlin multi-module Gradle project for Nexus Android Phone and Google TV / Android TV companion apps.

## Modules
- `:core:protocol` — Shared JSON envelope models (`v = 1`, `16,384`-byte limit), error codes, capability IDs, and strict validation matching `showcase/tauri/sidecar/device-protocol.mjs`.
- `:core:crypto` — Android Keystore abstraction, device identity, public-key representation, signer interface, and SHA-256 certificate fingerprint utilities (no private key export).
- `:core:network` — OkHttp client foundation, HTTPS/WSS transport interfaces, connection states, reconnection/heartbeat policies, and certificate pinning interfaces.
- `:core:store` — DataStore Preferences settings and pairing/identity metadata models (no plaintext private keys or auth tokens).
- `:core:capabilities` — Capability registry, `SAFE` / `ASK` / `BLOCK` policies, permission state abstractions, executor interface, and unsupported-operation errors.
- `:app-phone` — Phone shell (`com.nexus.companion.phone`, debug `.debug`), Compose Material 3.
- `:app-tv` — TV shell (`com.nexus.companion.tv`, debug `.debug`), Compose for TV Material 3 + `LEANBACK_LAUNCHER`.

## Build & Test
Standard build environment is **GitHub Actions `ubuntu-latest`** (`.github/workflows/android.yml`), using JDK 17 and Gradle `8.11.1`.
Local Gradle builds are intentionally avoided on low-RAM laptops.

```bash
gradle :core:protocol:test :core:capabilities:test :core:crypto:testDebugUnitTest :core:network:testDebugUnitTest :core:store:testDebugUnitTest :app-phone:assembleDebug :app-tv:assembleDebug
```

## Notes
- No real pairing, networking, Remote Protocol v2, ADB integration, screen mirroring, or release signing in D4.8.
- Exact Vise 32-inch TV model/OS compatibility remains to be verified in D4.10.

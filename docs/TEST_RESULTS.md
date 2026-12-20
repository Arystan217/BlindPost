# Verification results

Verified on the Codex Cloud Linux environment on **2026-12-19 UTC**. Browser runs used the Vite production build and Chromium. The simulated payment flow and real testnet flow were exercised separately.

| Tool | Version |
| --- | --- |
| Node.js | 24.22.3 |
| npm | 11.19.1 |
| SQLite (bundled with Node) | 3.54.1 |
| Vite | 8.4.4 |
| TypeScript | 6.0.3 |
| Chromium | 156.0.8078.79 |
| Playwright | 1.66.1 |
| Cloudflare blindrsa-ts | 0.4.6 |
| Live wallet zecd | 0.11.0-rc1 |

## Reproducible checks

| Command | Result |
| --- | --- |
| `npm ci` | Clean dependency install from the committed lockfile |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run build` | Passed. Vite warned that it externalized a Node crypto fallback imported by the blind RSA package. The real browser run exercised the Web Crypto path |
| `npm test` | 42 passing checks, including the synthetic wallet RPC and real-signature HTTP integration suite |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:e2e` | 1 passing Chromium scenario. Tested refresh recovery, QR decoding, download and import across contexts, invalid signature, successful send, replay, plaintext rendering, inbox authentication and mobile viewport |
| `npm run check:testnet` | Live receiver became ready on testnet with an owned Orchard-only address. A probe while the wallet was catching up returned unavailable |

The initial browser run surfaced a missing favicon as a console 404. A local favicon fixed it on rerun. The deliberate SQLite insertion failure in the HTTP suite logs a generic internal request error and asserts rollback.

## Real shielded testnet round trip

At **2026-12-19 20:29:12 UTC**, the app accepted a real **100,000 zatoshi (0.001 TAZ)** incoming testnet payment from a separate fresh, faucet-funded sender. The payer submitted the browser's ZIP-321 address, decimal amount and decoded memo to its wallet. The receiver independently reported all of the following:

| Observed wallet field or condition | Observation |
| --- | --- |
| Network | Zcash testnet |
| Source | Zcash Foundation lightwalletd, zecd 0.11.0-rc1 receiver |
| Output pool | Ironwood, delivered to the configured Orchard-only Unified Address |
| Output index | 0 |
| Mined height | 4,763,547 |
| Confirmations observed at claim | 3 |
| Receiver and memo bytes | Matched the invoice |
| Payment state | Confirmed automatically |

Chromium then claimed the signature, finalized and exported the credit, and imported it in an independent context. The fictional question appeared in the authenticated operator inbox. An identical credit submitted again returned **HTTP 409**. A fresh server instance recovered the persisted signature from the same live order and also returned HTTP 409 for that credit. No personal wallet, real funds, private key, UFVK, transaction ID, invoice memo or raw bearer credential is included in this evidence.

The x86_64 release archives were verified against their SHA256SUMS. Both tested HTTPS lightwalletd endpoints reported testnet branch `42e13092`. zecd 0.10.0 refused the unrecognized upgrade. The 0.11.0 release candidate connected and synchronized successfully. In Codex Cloud, the wallet's documented SOCKS support was routed through the configured HTTPS egress proxy, with TLS verification enabled. Direct wallet connections in that environment had DNS or route errors. The faucet funding was mined before it became spendable under the sender wallet's default confirmation policy. The first attempted payment returned insufficient spendable funds. After the funding note matured, one payment was successfully broadcast and redeemed.

The live smoke used the production browser UI, genuine signed testnet tokens and documented zecd RPC methods. It ran separately from the reproducible fixture-backed acceptance suite.

## Submission-day verification on Windows

On December 20, 2026, a second clean dependency installation from the committed lockfile and a production build succeeded on Windows (Node.js 24.22.3, npm 10.9.0, SQLite 3.54.1). Type checking, linting, all 42 automated checks and the Chromium end-to-end scenario passed. The npm dependency audit reported zero known vulnerabilities. The browser scenario used installed Google Chrome 159.0.8154.108 and tested credit file export, import in an independent browser context, replay rejection, authenticated inbox and a mobile viewport.

A separate manual Chrome session confirmed the QR payment request, simulated confirmation, browser credit claim, paste-based redemption in another tab and the protected inbox. Sending the same credit a second time was rejected, and only the first question appeared in the inbox.

The Windows test cleanup was corrected to close SQLite before deleting its temporary files. The Unix-specific issuer file mode assertion remains active on POSIX hosts. The Windows browser and fixture checks used simulated payment events, and the real testnet result is documented above.

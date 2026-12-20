# BlindPost

**Pay privately. Speak anonymously.** Send a question to a research inbox using a single-use credit purchased with shielded testnet Zcash. Your browser blinds the credit before purchase, then unblinds and exports it for later use.

**Zcash Build Weekend Kazakhstan · Category II — Identity, Access & Communication**

## Team

| Name | Role |
| --- | --- |
| Arystan Kudaibergenov | Project lead |
| Alikhan Zarubay | Product design and demo |

## Project Description

Anonymous inboxes let people ask questions without attaching an identity, but open inboxes are cheap to spam. BlindPost charges 0.001 TAZ for one question to **Research Q&A**, a fictional recipient inbox. Visitors buy a credit, save it locally, and can use it later from a different browser context. The operator sees the submitted plaintext and that a valid credit was used.

Shielded Zcash supplies the payment and encrypted invoice memo. An [RFC 9474 blind signature](https://www.rfc-editor.org/rfc/rfc9474.html) lets the server sign the credit before it sees its random serial. The exported credit contains no invoice ID, transaction ID, payment memo or recovery secret.

## Zcash Integration

| Feature | Implementation |
| --- | --- |
| Payment request | [ZIP-321](https://zips.z.cash/zip-0321) URI and QR with an Orchard-only [testnet Unified Address](https://zips.z.cash/zip-0316), 100,000 zatoshis, and a unique encoded memo |
| Wallet | Local, authenticated zecd RPC. BlindPost only reads chain readiness, address ownership, wallet capabilities and per-output history |
| Confirmation | Exact receiver, integer amount and [ZIP-302](https://zips.z.cash/zip-0302) memo, mined after invoice creation height, sufficient confirmations, and unique network/txid/pool/output identity |
| Issuance and replay | BlindPost issues one persisted blind signature per eligible receipt. SQLite atomically consumes one credit when a message is saved |
| Demo | Simulates the incoming payment through the same output validator and persistence logic. Browser cryptography, credit issuance and replay protection run normally |

Zcash enforces the transaction rules. BlindPost enforces the amount and memo policy, credit scope, invoice deadlines and single use. The receiver wallet can read the payment amount and memo. The message stays off-chain. See the [testnet setup](docs/TESTNET_SETUP.md) and [test evidence](docs/TEST_RESULTS.md).

## Installation

Use Node.js 24 LTS and npm. Verified versions are in [test results](docs/TEST_RESULTS.md).

```sh
npm ci
npm run build
```

The build includes a local React UI, served with the HTTP API. No wallet, blockchain access, or online service is needed after installing dependencies for the demo. Optional overrides go in a private `.env` copied from [the example](.env.example).

On first launch the server creates a stable RSA issuer key and SQLite database in `.blindpost/<mode>/<issuer>/<inbox>/<epoch>/`. It generates a strong operator secret in that same directory if `ADMIN_SECRET` is unset and prints the file path. Read the file locally to sign in at `/inbox`. Keep the data directory private and backed up if you need to recover issued or spent credits. For disposable demo data, choose a new `DATA_DIR` and relaunch. Ordinary startup preserves prior data.

On Windows, place `DATA_DIR` in a location restricted to your own account by filesystem access controls. The POSIX file modes used for issuer keys and secrets do not set Windows ACLs. For the live wallet setup, use the POSIX commands in [Testnet Setup](docs/TESTNET_SETUP.md) on a compatible Linux environment, such as WSL.

## Running the Project

### Demo without a wallet

```sh
npm run demo
```

Open [http://localhost:3000](http://localhost:3000). Create a payment request, choose **Simulate confirmed test payment**, claim the credit, and save the JSON. Open [http://localhost:3000/redeem](http://localhost:3000/redeem) in a fresh browser profile, import the file, and send a fictional question. Import the file again to see the already-used error. Open [http://localhost:3000/inbox](http://localhost:3000/inbox) with the locally generated operator secret to see the message and aggregate counts.

### Live testnet

Set up a dedicated testnet receiver with zecd, configure the owned Orchard-only address and local RPC authentication as described in [Testnet Setup](docs/TESTNET_SETUP.md), and run:

```sh
npm run check:testnet
npm run start:testnet
```

Use a separate disposable testnet sender wallet with enough TAZ for the credit and network fee. Copy the exact address, amount and memo or open the ZIP-321 request with a compatible wallet. Live mode returns a wallet-unavailable state until it can verify testnet, the wallet's sync state and the address policy. Create the invoice after the wallet is ready. If requests report an origin error, make the browser tab URL match `APP_ORIGIN` exactly. Keep the wallet's RPC on loopback and use HTTPS when serving the browser UI remotely.

## Testing

```sh
npm test
npm run typecheck
npm run lint
npm run build
npx playwright install chromium
npm run test:e2e
```

If Chromium is already installed, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its path. The browser test runs the production build against synthetic payment mode. Unit and integration tests verify live RPC response validation, real blind signatures, wrong scope and malformed inputs, atomic and durable replay prevention, and operator authentication. See [Test Results](docs/TEST_RESULTS.md), [Protocol](docs/PROTOCOL.md) and [Threat Model](docs/THREAT_MODEL.md).

## Project Limitations

- Testnet prototype for one inbox and a configured campaign. It has no built-in refunds or support for production ZEC.
- The bearer credit can be shared or stolen and used once by its holder. Payment raises the cost of repeated posting. It does not establish human uniqueness.
- IP addresses, timing, a small anonymity set and tracking outside BlindPost may allow correlation. The server and inbox operator can read plaintext questions.
- The issuer controls its key and can mint or censor credits. The client trusts the published key within a campaign. Blind RSA is not post-quantum secure.
- Low confirmation requirements expose the service to reorgs. A payment must be observed with sufficient confirmations before invoice expiry. An already minted credit cannot be revoked by a later reorg. Underpayment, overpayment, missing or altered memos, and late payments require operator support.
- The verified adapter targets zecd's testnet RPC and an owned Orchard-only Unified Address. Wallets differ in ZIP-321 handling. Copying the individual fields works when a wallet supports shielded memos but cannot open the QR.

## Attribution and AI disclosure

BlindPost implements the browser credit flow, invoice and receipt validation, SQLite persistence, redemption, recipient inbox and tests in this repository. ZIP-321, ZIP-302, ZIP-316, and RFC 9474 are existing standards. Cloudflare's blind RSA library, zecd and other dependencies are credited in [Third-Party Notices](THIRD_PARTY_NOTICES.md). Project code is licensed under [MIT](LICENSE).

Related prior art includes [BlindVault](https://github.com/rawbytedev/blindvault), the [Zcash shielded messaging RFI](https://forum.zcashcommunity.com/t/rfi-shielded-messaging-not-your-keys-not-your-messages/45587), [Ursa Chat](https://forum.zcashcommunity.com/t/what-if-private-messaging-was-completely-future-proof-introducing-ursa-chat/56670), [Zunker Post](https://github.com/zunkerlabs/post) and [SIWZ](https://siwz.vercel.app/). BlindPost uses its own application code and design.

Both BlindPost team members collaborated on the project concept and direction, reviewed implementation decisions, tested and validated the application, supervised the demo and prepared hackathon submission. OpenAI Codex assisted with the architecture, implementation, tests, debugging, and documentation.

## Demo

**Video link** — [BlindPost demo on Telegram](https://t.me/zcashkz/595/1685).

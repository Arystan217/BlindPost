# Threat model

| Role | Can observe | Controls and assumptions |
| --- | --- | --- |
| Payer browser | Blinded and unblinded credit, recovery secret, requesting tab and payment URI | Browser CSPRNG, validated pinned issuer key, session-only recovery. A compromised browser can expose all data |
| Payer wallet | Recipient, amount, memo and sender transaction | Separate disposable testnet wallet. User keeps wallet keys and receipt private |
| Receiver wallet watcher | Own incoming shielded amount, memo, output and transaction metadata | Authenticated loopback RPC. Prefer a watch-only receiver. External chain service and wallet are trusted for chain state |
| Blind issuer | Invoice, blinded bytes, receipt, status, blind signature and shared policy | Scope-specific stable key, strict recovery CAP, unique outputs, transactional issuance. Malicious operators can issue arbitrary credits or censor buyers |
| Redeemer and message server | Prepared credit, signature, message, timing and network metadata | Canonical scope verification, unique replay fingerprints and short-lived client state. Valid credit conveys no payer identity |
| Inbox operator | Plaintext messages, dates, independent IDs and aggregate status counts | High-entropy admin secret. A server administrator can read the underlying separate records |

The blind-signature workflow removes the payment identifier from the credit and keeps the canonical serial out of issuance. It relies on library correctness, secure randomness, valid key parameters and an issuer that shares one public key throughout the cohort. The configured server publishes a stable key. A malicious fork of the client, unique keys per buyer or altered operator code could defeat the privacy goal.

Network observers or operators may correlate timestamps, message style, IP addresses, browser fingerprints or a small anonymity set. BlindPost does not use analytics, external scripts or persistent browser tracking. The two public flows use no shared cookies. A transport proxy or deployment may keep its own network logs. This app intentionally omits request body, authorization, message and IP logging. The server can see and store plaintext messages. A credit file is a single-use bearer capability.

Only an owned Orchard-only testnet address is eligible. Wallet responses with a transparent pool, an incorrect memo or incorrect integer amount, change, outgoing, conflicts, pre-invoice height, a late block timestamp or insufficient confirmations cannot authorize issuance. Exact eligible outputs are reserved in SQLite. After first issuance, a reorg cannot revoke an exported bearer credit. Chain selection and confirmation thresholds are operational assumptions.

Global in-memory rate limits reduce load without storing IP buckets. The application only supports one process-scoped campaign per port. Token buckets reset after restart and are not a distributed flood defense. HTTPS, a trusted host and the SQLite/key file permissions matter when running outside localhost. Protect and back up the database and key together. Rolling back durable state from an old backup can reopen a credit already used after that backup.

RSA blind signatures are not post-quantum secure. This prototype has no end-to-end message encryption or production security audit.

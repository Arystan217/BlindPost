# Submission handoff

**Project:** BlindPost

**Category:** II — Identity, Access & Communication

**Pitch:** BlindPost lets a research inbox accept anonymous questions backed by a small shielded Zcash payment. A browser-generated, blind-signed, one-use credit carries no invoice reference when it is redeemed.

## Technical summary for the form

BlindPost uses ZIP-321 payment links and QR codes with shielded invoice memos. It reads a dedicated testnet wallet to verify an exact incoming payment before issuing an RFC 9474 blind signature. The browser exports the finalized credit, and a separate redemption route verifies its signature and atomically prevents double use. Demo mode runs the same credit protocol with simulated payment events for offline judging. The recipient signs in to see plaintext messages and aggregate counts. Timing and IP correlation remain possible.

## Team actions

- Confirm participant names and roles in the root README and individual Luma registration.
- Ensure judges can access the repository. Record the exact reviewed commit using `git rev-parse HEAD`.
- Record a video of at most three minutes using the [storyboard](DEMO_SCRIPT.md), post it in the event's Telegram Submission topic and use that post link in the form.
- Submit the final repository, commit, video and team details in Category II by **December 20, 2026, at 23:59 Astana time (UTC+5)**. Fill any required contact fields privately and disclose AI assistance and prior art as documented in the README.

[Event](https://buildz.cash/) · [Category II](https://buildz.cash/category/identity-access-communication) · [Submission form](https://buildz.cash/submit)

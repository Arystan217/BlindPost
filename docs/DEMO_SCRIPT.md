# Three-minute demo

Use the fictional **Research Q&A** inbox and the question “What is the right way to document uncertainty in a research result?” Keep wallet keys, operator secret, exported bearer credit and full private transaction history outside the recording.

| Time | Show | Say |
| --- | --- | --- |
| 0:00–0:20 | Research Q&A landing page | An anonymous inbox is easy to spam. BlindPost charges a small shielded payment for a credit whose signature does not carry the payment reference. |
| 0:20–0:45 | Click **Create payment request**, show the amount, unique memo and QR | The browser makes a random credit and blinds it before requesting an invoice. This shielded request costs 0.001 TAZ. |
| 0:45–1:15 | Pay with a disposable testnet wallet and show **Payment confirmed** | The receiving wallet checks the exact amount, memo, receiver and confirmations. Cut the wait and disclose the edit. If recording Demo mode, call out **Simulated payment** and use its button. |
| 1:15–1:35 | Claim and save the JSON | The server signs the blinded credit after payment. The browser finalizes it locally and saves a one-use file. |
| 1:35–2:00 | New browser context at `/redeem`, import and send | The send page needs the credit and question. The workflow sends no receipt or payment identifier. |
| 2:00–2:25 | Import the same file again and submit | The second use is rejected. If time permits, also show a modified credit's signature error. |
| 2:25–2:45 | Protected inbox already signed in | The operator sees the fictional question, a valid-credit indicator and aggregate counts. |
| 2:45–3:00 | Terminal tests and closing | The protocol separates payment and message records. Timing or IP can still correlate them. The server reads messages. This is a testnet prototype. |

Keep playback under three minutes. [Setup](TESTNET_SETUP.md) · [Test results](TEST_RESULTS.md)

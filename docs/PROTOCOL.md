# BlindPost protocol

## Purchase and redemption

```mermaid
sequenceDiagram
    participant Browser as Purchase browser
    participant Issuer as BlindPost issuer
    participant Wallet as Testnet receiver wallet
    participant Redeemer as Separate browser
    participant Inbox as BlindPost inbox
    Browser->>Issuer: Read shared public policy and key
    Browser->>Browser: Create random serial, prepare and blind
    Browser->>Issuer: Blinded bytes and recovery secret digest
    Issuer-->>Browser: Invoice (address, amount, memo, expiry)
    Note over Browser,Wallet: Separate sender wallet pays using ZIP-321 request
    Issuer->>Wallet: Read sync state and per-output history
    Browser->>Issuer: Claim using invoice ID and recovery secret
    Issuer-->>Browser: Persisted blind signature for immutable invoice bytes
    Browser->>Browser: Finalize and verify locally
    Browser-->>Redeemer: User transfers exported credit JSON
    Redeemer->>Inbox: Credit JSON and plaintext message
    Inbox->>Inbox: Verify signature and scope, atomically record spend and message
    Inbox-->>Redeemer: Independent message receipt
```

## Shared policy and dedicated key

One issuer public key is shared across an inbox's mode and campaign epoch. The public configuration includes mode, issuer, inbox, epoch, expiry, price, and the SHA-256 fingerprint of DER SPKI. The signing suite is **RSABSSA-SHA384-PSS-Randomized** with a 3072-bit key and exponent 65537. Issuer keys and SQLite state persist under separate scope directories. The issuer DB binds the key fingerprint and validity date. Use a new epoch to change the validity policy rather than editing deployment state.

The browser generates a 32-byte random serial and encodes the following positional JSON array as UTF-8 with no whitespace or base64url padding.

```json
["blindpost/v1","testnet","blindpost","research-qa","build-weekend","<32-byte serial in base64url>"]
```

RFC 9474 randomized preparation prefixes 32 random bytes. The browser sends only the blinded message to the signer. It keeps the preparation, inverse and public key in tab session storage while the invoice is pending. The independent recovery secret secures status and signing for that order. Only its digest is stored on the server. Both steps use POST JSON with no secrets in URLs. The signer has no credit serial or prepared message at issuance.

## Payment and signature state

```mermaid
stateDiagram-v2
    [*] --> awaiting
    awaiting --> awaiting: Waiting note or insufficient confirmations
    awaiting --> expired: Invoice elapsed
    awaiting --> confirmed: Matching uniquely identified wallet output
    confirmed --> issued: Persist signature for original blinded request
    issued --> issued: Retry returns saved signature
```

An invoice stores the exact blinded bytes, amount, receiver, expiry, scanned height and a random memo challenge. It accepts only a timestamp- and height-eligible output with a matching memo and amount before expiry. Testnet rechecks the recorded output before first signature issuance. Concurrent claims can compute on the same immutable bytes and finish with the single signature stored by the database. The server will not substitute a fresh blinded request for a paid invoice.

## Export and redeem

The credential JSON has four fields `version`, `keyId`, `preparedMessage`, and `signature`. It contains no payment data. The browser verifies the finalized signature using its previously pinned key and clears pending storage. Move the JSON file privately to another browser context if desired.

Redemption verifies the signature over the full prepared buffer and then strictly parses the signed scope and canonical serial. The database derives its unique replay key from SHA-256 over the domain-separated canonical scope and serial. The randomized prefix and signature have no effect on this key. The spend record and independent message insert share a transaction. A simultaneous or later replay gets HTTP 409. If a message insert fails, SQLite rolls back the spend.

The operator sees message text and time with a valid-credit indication. By design, the messages table has no foreign key to payments, invoices or spent credits. See [Threat Model](THREAT_MODEL.md) for observable metadata and assumptions.

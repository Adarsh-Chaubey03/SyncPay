# SyncPay Phase 7 — Bridge Ingestion, Validation & Simulated Settlement

## Scope

Phase 7 connects collected Phase 6 mesh packets to backend cryptographic validation and an atomic simulated ledger settlement. It does not add real payment rails or move real funds.

## Transport and financial lifecycles

- `MeshPacket` represents transport and delivery only.
- `BridgeUpload` represents one authenticated bridge upload attempt.
- `PaymentInstruction` represents the signed payment intent.
- `Transaction` is the authoritative simulated financial outcome.
- `SETTLED` means the MongoDB ledger debit and credit committed successfully.

## Bridge authentication

The development-only bridge mechanism uses:

- `Authorization: Bearer <SYNC_PAY_DEV_BRIDGE_TOKEN>`
- `X-SyncPay-Bridge-Device-Id: <registered bridge deviceId>`

The registered device must exist, have `bridgeEnabled: true`, and be `ACTIVE`. The caller cannot authenticate by a body-supplied bridge ID alone. This mechanism is explicitly a simulation boundary; it is not production identity federation.

## Ingestion

The upload endpoint validates up to 100 packet references, requires a unique `uploadId`, resolves the packet and instruction, and durably creates a `BridgeUpload` before processing begins. Response acknowledgement means the database accepted transport, not that the payment settled.

Each packet record is processed independently:

1. Confirm packet and instruction reference consistency.
2. Confirm ciphertext hash and envelope fingerprint.
3. Decrypt and verify AES-GCM.
4. Decode and validate canonical instruction fields.
5. Verify Ed25519 signature and signing device ownership.
6. Validate account, currency, expiry, nonce, and replay constraints.
7. Settle atomically or create a durable terminal rejection.

## Idempotency

The ciphertext hash and payment instruction identity are the established duplicate keys. MongoDB unique indexes and conditional updates are authoritative; Redis is only a short-lived coordination cache.

Deduplication order is:

1. Existing terminal or processing upload/packet outcome.
2. Existing `PaymentInstruction` and nonce.
3. Existing `Transaction` by instruction.
4. MongoDB unique indexes in the settlement transaction.
5. Redis lock as a best-effort concurrency accelerator.

Redis failure must not block MongoDB-safe processing. Stale Redis claims must never override committed MongoDB records.

## Settlement transaction

The MongoDB transaction performs:

- Conditional sender debit only if active and balance is sufficient.
- Recipient credit only if active.
- Creation of exactly one `Transaction`.
- Terminal idempotency and upload outcome updates.

The sender debit and recipient credit are conditional. A transaction failure aborts the whole MongoDB session.

## Retry behavior

- Permanent envelope, signature, instruction, account, currency, expiry, and replay failures are terminal rejections.
- MongoDB or Redis temporary failures leave processing retryable.
- Duplicate outcomes reference the existing upload/transaction.
- Terminal outcomes are never overwritten.

## Runtime requirements

Local development and integration tests require MongoDB as a replica set because financial writes use transactions. Redis is optional for availability and coordination.

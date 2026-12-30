# SyncPay Database Design

## Scope and authority

MongoDB stores durable identity, account, instruction, packet metadata, upload, idempotency, and ledger records. It is the only durable source of financial truth. Redis may coordinate short-lived claims, but a Redis entry is never proof of settlement and cannot replace MongoDB uniqueness constraints or transaction records.

The Mongoose schemas are in `apps/server/src/models/`. References below are MongoDB `ObjectId` references; MongoDB does not enforce foreign keys, so later services must verify referenced documents and maintain these invariants.

## Entity relationships

```mermaid
erDiagram
  USER ||--o{ ACCOUNT : owns
  USER ||--o{ DEVICE : registers
  ACCOUNT ||--o{ PAYMENT_INSTRUCTION : sends
  ACCOUNT ||--o{ PAYMENT_INSTRUCTION : receives
  PAYMENT_INSTRUCTION ||--o{ MESH_PACKET : carried_by
  PAYMENT_INSTRUCTION ||--o| TRANSACTION : settles_as
  ACCOUNT ||--o{ TRANSACTION : debited_or_credited
  DEVICE ||--o{ BRIDGE_UPLOAD : submits
  MESH_PACKET }o--o{ BRIDGE_UPLOAD : included_in
  PAYMENT_INSTRUCTION ||--o| IDEMPOTENCY_RECORD : deduplicated_by
  TRANSACTION ||--o| IDEMPOTENCY_RECORD : outcome_for
```

| Model                           | Ownership and purpose                                                                                     | Important validation                                                                                                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `User`                          | Registered user identity and profile.                                                                     | Unique `userId`; normalized optional email; profile only, no password, token, or private key.                                                                                        |
| `Account`                       | Simulated balance owned by a user.                                                                        | Positive identity, uppercase three-letter currency, non-negative safe-integer `balanceMinor`, and account status.                                                                    |
| `Device`                        | Registered user device and non-secret public-key metadata.                                                | Unique `(ownerId, deviceId)`; an optional Ed25519 fingerprint is metadata only.                                                                                                      |
| `PaymentInstruction`            | Canonical payment intent, separate from settlement.                                                       | Unique instruction ID and nonce, distinct sender/recipient accounts, positive safe-integer amount, currency, expiry, and intent status.                                              |
| `MeshPacket`                    | Transport identity and delivery metadata only.                                                            | Unique packet ID, instruction reference, SHA-256-format ciphertext fingerprint, non-negative hop count and TTL, transport status. Ciphertext remains opaque to this metadata record. |
| Phase 4 signing/envelope fields | Device public-key metadata, instruction signing metadata, and bounded MongoDB encrypted-envelope storage. | Public signing keys only; private Ed25519/RSA keys never stored. Signing nonce uniqueness is scoped by signing device.                                                               |
| `Transaction`                   | Auditable authoritative ledger outcome.                                                                   | Unique transaction ID and instruction; positive integer amount; account, instruction, and bridge-upload references; pending/settled/rejected status and outcome timestamps.          |
| `IdempotencyRecord`             | Durable duplicate-processing/recovery evidence.                                                           | Unique 64-hex digest key; optional unique instruction reference; processing state, transaction reference, expiry and retry metadata.                                                 |
| `BridgeUpload`                  | One bridge submission attempt and its packet references.                                                  | Unique upload ID, bridge device reference, 1–100 packet references, processing status and optional failure code.                                                                     |

Money uses integer minor units throughout; no floating-point balance or amount is stored. The currency is explicit and must match between instruction and both accounts when processing is later implemented. Application-level reference validation and same-currency enforcement remain service responsibilities.

## Indexes and database enforcement

| Collection         | Index                                                                                                                                   | Reason                                                                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User               | unique `userId`; unique partial `email` when present                                                                                    | Identity lookup and duplicate registration prevention without making absent emails collide.                                                                    |
| Account            | unique `accountId`; unique `vpa`; `{ownerId, status}`                                                                                   | Stable account/VPA lookup and owner account listing/filtering.                                                                                                 |
| Device             | unique `{ownerId, deviceId}`; `{status, bridgeEnabled}`                                                                                 | Enforce ownership-scoped identity and find active bridge-capable devices.                                                                                      |
| PaymentInstruction | unique `instructionId`; unique `nonce`; `{senderAccountId, createdAt:-1}`; `{status, expiresAt}`                                        | Intent identity/replay enforcement, sender history, and expiry scans.                                                                                          |
| MeshPacket         | unique `packetId`; `{instructionId, createdAt:-1}`; `ciphertextHash`; `{status, updatedAt}`                                             | Packet identity, instruction history, digest lookup, and transport queue scans. Digest index is non-unique because repeated deliveries must remain observable. |
| Transaction        | unique `transactionId`; unique `instructionId`; unique partial `ciphertextHash` when `status=SETTLED`; sender/recipient history indexes | Enforce at most one ledger outcome per intent and at most one successful settlement per ciphertext, and support account history.                               |
| IdempotencyRecord  | unique `key`; unique partial `instructionId` when present; `expiresAt`                                                                  | Durable deduplication and intent lookup, plus recovery/retention scans.                                                                                        |
| BridgeUpload       | unique `uploadId`; `{bridgeDeviceId, createdAt:-1}`; multikey `packetIds`; `{status, createdAt}`                                        | Upload identity/history, reverse packet lookup, and processing queue.                                                                                          |

Mongoose `unique` declarations describe MongoDB indexes; they are not validators. Production startup/deployment must ensure the indexes are actually built, and duplicate-key failures must be handled as database conflicts. The settlement uniqueness constraints must remain in MongoDB even if Redis coordination is present.

`IdempotencyRecord.expiresAt` intentionally has a regular index, not a TTL index. TTL deletion is asynchronous and is unsuitable as replay protection; deleting evidence after an elapsed timestamp could permit replay. Retention and deletion must be an explicit policy that preserves durable transaction uniqueness and the required replay window. Expiry scans can find records for controlled cleanup/recovery.

## Atomic financial operations

MongoDB must run as a replica set (including the local Compose deployment) for multi-document transactions. Future settlement code must use one MongoDB session/transaction to conditionally debit the sender, credit the recipient, and create the final `Transaction`; all writes must commit together or roll back together. Balance checks and updates must be conditional/atomic to avoid negative balances and concurrent lost updates. The transaction should be committed before reporting settlement success.

No settlement, balance mutation, or transaction execution is implemented in Phase 3. Redis is not authoritative, and its failure must never cause a successful-looking ledger result. The existing Compose MongoDB replica-set configuration is available, but Docker is required to verify it at runtime.

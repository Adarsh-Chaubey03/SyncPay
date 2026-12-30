# SyncPay Phase 5: Offline Payment Creation and Local Packet Queue

## Objective

Phase 5 prepares a payment instruction for offline transport without claiming that it was delivered or settled.

The workflow is:

1. Read the cached sender account, device, signing key, currency, and public RSA configuration.
2. Accept and validate a recipient account or VPA and minor-unit amount.
3. Generate a unique instruction ID and cryptographically secure nonce.
4. Construct a canonical instruction with a 15-minute default expiry.
5. Sign canonical bytes using the browser Ed25519 private key.
6. Verify the generated signature locally.
7. Encrypt the signed instruction using RSA-OAEP-256 and AES-256-GCM.
8. Calculate and verify the SHA-256 envelope fingerprint and ciphertext hash.
9. Wrap the encrypted envelope into `MeshPacket`-compatible metadata.
10. Persist the envelope and lifecycle metadata in IndexedDB.

No mesh forwarding or bridge upload is implemented by this phase.

## Architecture

The client is divided into focused modules:

- `apps/client/src/crypto/payment-crypto.ts` validates input and constructs canonical instructions.
- `apps/client/src/crypto/device-crypto.ts` owns Ed25519 and hybrid envelope primitives.
- `apps/client/src/offline/payment-queue.ts` owns IndexedDB and queue operations.
- `apps/client/src/offline/payment-service.ts` orchestrates payment creation.
- `apps/client/src/offline/payment-lifecycle.ts` validates local lifecycle transitions.
- `apps/client/src/App.tsx` is the UI and orchestration boundary.

The existing shared `PaymentInstructionStatus`, `MeshPacketStatus`, and transition exports remain authoritative transport contracts.

## IndexedDB schema

Database: `syncpay-offline-payment-queue`

Schema version: `1`

### `queuedPackets`

Key path: `packetId`

Indexes:

| Index            | Key              | Unique |
| ---------------- | ---------------- | ------ |
| `instructionId`  | `instructionId`  | Yes    |
| `ciphertextHash` | `ciphertextHash` | Yes    |
| `status`         | `status`         | No     |
| `expiresAt`      | `expiresAt`      | No     |
| `createdAt`      | `createdAt`      | No     |

The packet record contains:

- Packet ID
- Instruction ID
- Ciphertext SHA-256 hash
- Encrypted envelope
- Envelope fingerprint
- Hop count
- TTL remaining
- Local queue status
- Creation, update, and expiry timestamps

It does not contain the canonical instruction, signed instruction JSON, signing private key, or plaintext amount metadata.

### `paymentLifecycle`

Key path: `instructionId`

This store records only instruction and packet lifecycle identifiers/statuses. It contains no plaintext payment payload.

### `offlineConfig`

Key path: `key`

This store caches the local sender account, device ID, signing key ID, currency, RSA key ID, and public RSA PEM. Only public encryption configuration is cached.

## Lifecycle

Payment lifecycle:

- `CREATED`
- `SIGNED`
- `ENCRYPTED`
- `QUEUED`
- `DISCARDED`

Packet lifecycle:

- `QUEUED`
- `TRANSMISSION_PENDING`
- `UPLOAD_FAILED`
- `UPLOAD_ACKNOWLEDGED`
- `TTL_EXPIRED`
- `DISCARDED`

Locally queued means the encrypted packet is durable in browser storage. It does not mean `FORWARDING`, relay delivery, bridge receipt, or successful settlement.

Expiry or TTL exhaustion becomes `TTL_EXPIRED`. Persistence failures discard the local lifecycle record and do not create a successful queue result.

## Security

- Ed25519 private keys remain in the development browser key database.
- Browser private JWK storage is a development-stage boundary only.
- Private RSA keys are never requested, stored, or placed in Vite environment variables.
- Public RSA configuration is cacheable in IndexedDB and is used only for encryption.
- Input, expiry, envelope, signature, and fingerprint checks run before queue persistence.
- Plaintext signed instructions are only present transiently during the in-memory creation operation.
- IndexedDB stores encrypted envelopes and opaque lifecycle metadata only.
- Sensitive values are not logged.

## Offline operation

After the sender account, device identity, signing key ID, public RSA PEM, and RSA key ID have been initialized and cached, payment creation can be performed with the network disconnected.

Public RSA configuration can be fetched once while online and cached locally. Private RSA material is never involved in browser setup.

# SyncPay Phase 5: Offline Payment Creation and Local Packet Queue

## Objective

Phase 5 prepares a payment instruction for offline transport without claiming that it was delivered or settled.

The workflow is:

1. Read the cached sender account, device, signing key, currency, and public RSA configuration.
2. Accept and validate a recipient `Account ID` and minor-unit amount. VPA input is not supported.
3. Generate a unique instruction ID and cryptographically secure nonce.
4. Construct a canonical instruction with a 15-minute default expiry; custom TTL values are positive whole seconds from 1 through 900.
5. Sign canonical bytes using the browser Ed25519 private key.
6. Verify the generated signature locally.
7. Encrypt the signed instruction using RSA-OAEP-256 and AES-256-GCM.
8. Calculate the SHA-256 envelope fingerprint and ciphertext hash independently:
   - `ciphertextHash` hashes only the decoded `ciphertextBase64` bytes.
   - `envelopeFingerprint` hashes the deterministic UTF-8 JSON serialization of the ordered envelope fields.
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

## Device registration

The browser generates or reloads its Ed25519 identity from the development-only device-key IndexedDB database. It registers only the exported Ed25519 public key, device ID, owner user ID, and signing key ID through `POST /api/devices/register`. The private JWK is never included in the request or stored in Vite environment variables. A successful response and the public-key fingerprint are persisted with the offline configuration; failed requests do not create a local registered state, so retrying the same device/key registration is safe.

The current registration route is an unauthenticated development endpoint and returns 404 in production. The development `ownerUserId` is caller-supplied and is not an identity proof. The UI distinguishes a locally queued packet from a registered device and does not describe an unregistered device as transmission-ready. Registration itself does not provide production authentication or a transmission implementation.

Browser private JWK storage is development-only. Browser storage is exposed to same-origin script compromise, and production authentication, secure key custody, and device recovery/revocation workflows remain unimplemented.

## Recipient account identity

The recipient field is an account ID, resolved by the backend using the account model's `accountId`. Account IDs are 1-128 ASCII letters, digits, or `.`, `_`, `:`, and `-` characters. A VPA such as `name@bank` is not an account ID. VPA resolution remains out of scope until a real identity-resolution contract and implementation exist; no mock resolver is used.

## Hash semantics and canonical envelope serialization

Envelope version 1 is unchanged. The API request contract advances from OpenAPI `0.4.0` to `0.5.0` because `ciphertextHash` is now required; older callers that submit only the envelope fingerprint must update. The deterministic envelope serialization is compact UTF-8 JSON with fields in this order: `envelopeVersion`, `asymAlgorithm`, `symAlgorithm`, `rsaKeyId`, `encryptedAesKeyBase64`, `ivBase64`, `ciphertextBase64`, `authTagBase64`, and `canonicalizationVersion`. No other packet or lifecycle metadata participates in the fingerprint.

`ciphertextHash` is SHA-256 over bytes decoded from `ciphertextBase64`; key-wrap, IV, tag, RSA key ID, and envelope metadata do not participate. `envelopeFingerprint` is SHA-256 over the canonical serialization above. The client calculates both values; the server independently recalculates and verifies both supplied values before persistence. Because the hash fields are packet metadata and are not encoded in envelope version 1, the envelope protocol version does not change.

Server-side packet documents written before this remediation used the former full-envelope calculation for `ciphertextHash`. No MongoDB data migration is performed here; any deployment retaining such documents must migrate them in a controlled maintenance operation before relying on hash semantics across old and new records.

## TTL rules

The default absolute instruction lifetime is 900 seconds. A requested TTL must be an integer in `[1, 900]`; the client sets signed `expiresAt` from that requested TTL, and the server rejects an instruction whose expiry is reached or whose signed lifetime is outside the permitted range. Expiry is distinct from the packet's hop-count `ttlRemaining`; either elapsed expiry or exhausted hops moves a local packet to `TTL_EXPIRED`.

## IndexedDB schema

Database: `syncpay-offline-payment-queue`

Schema version: `2`

### `queuedPackets`

Key path: `packetId`

Indexes:

| Index            | Key              | Unique |
| ---------------- | ---------------- | ------ |
| `instructionId`  | `instructionId`  | Yes    |
| `ciphertextHash` | `ciphertextHash` | Yes    |
| `status`         | `status`         | No     |
| `expiresAt`      | `expiresAt`      | No     |
| `ttlRemaining`   | `ttlRemaining`   | No     |
| `createdAt`      | `createdAt`      | No     |

Version 2 upgrades existing stores and adds the non-unique `ttlRemaining` index without weakening the unique instruction or ciphertext indexes. It performs a one-time migration of older local packets, recalculating `ciphertextHash` from decoded ciphertext bytes and recording hash version 2. A collision or storage failure aborts the migration and is reported; unique duplicate protection is not weakened. Packet insertion checks duplicates and adds the packet/lifecycle in one read-write transaction; unique indexes remain the final race-safe guard. Queue methods close database connections in `finally` paths and wait for transaction completion or abort. Unavailable IndexedDB and quota failures are explicit errors.

Expiry processing reads eligible records through the `expiresAt` and `ttlRemaining` indexes instead of loading/scanning the queue. It updates packet and lifecycle records atomically. Repeated expiry is safe; acknowledged or already-expired packets are not re-expired.

The packet record contains:

- Packet ID
- Instruction ID
- Ciphertext SHA-256 hash
- Ciphertext hash semantics version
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

Local `QUEUED` means persistence only and has no shared transport state. A local transmission attempt is not evidence of shared mesh injection or delivery. Only explicit transport state updates map to shared `UPLOAD_FAILED`, `UPLOAD_ACKNOWLEDGED`, or `TTL_EXPIRED`; no packet is delivered or acknowledged by being written to IndexedDB. Shared mesh states such as `INJECTED`, `FORWARDING`, `RELAYED`, and `HELD_BY_BRIDGE` are not currently produced by this client.

Expiry or TTL exhaustion becomes `TTL_EXPIRED`. Persistence failures discard the local lifecycle record and do not create a successful queue result.

## Security

- Ed25519 private keys remain in the development browser key database.
- Browser private JWK storage is a development-stage boundary only.
- Private RSA keys are never requested, stored, or placed in Vite environment variables.
- Public RSA configuration is cacheable in IndexedDB and is used only for encryption.
- `POST /api/devices/register` is disabled in production and is not authenticated in development. Caller-supplied owner IDs must not be trusted as production identity.
- Input, expiry, envelope, signature, and fingerprint checks run before queue persistence.
- Plaintext signed instructions are only present transiently during the in-memory creation operation.
- IndexedDB stores encrypted envelopes and opaque lifecycle metadata only.
- Sensitive values are not logged.

## Offline operation

After the sender account, device identity, signing key ID, public RSA PEM, and RSA key ID have been initialized and cached, payment creation can be performed with the network disconnected.

Public RSA configuration can be fetched once while online and cached locally. Private RSA material is never involved in browser setup.

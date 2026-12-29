# SyncPay Requirements

## Functional Requirements

### Payment creation

- FR-1: A sender must be able to enter a receiver, amount, and authorization secret.
- FR-2: The system must create a unique PaymentInstruction for each payment attempt.
- FR-3: The instruction must include sender, receiver, amount, nonce, signing time, and authorization-related metadata.
- FR-4: The sender service must sign the instruction with the sender's Ed25519 private key and verify the signature before processing.
- FR-5: The instruction must be encrypted using an ephemeral AES-256-GCM session key and RSA-2048 OAEP-SHA-256 for the session key.
- FR-6: The sender device must wrap the ciphertext in a MeshPacket with a unique packet ID, creation time, and initial TTL.

### Offline queue and mesh

- FR-7: The client must persist packets locally until delivery is confirmed or operational policy discards them.
- FR-8: The mesh simulator must support registering devices, injecting packets, gossip rounds, packet state, and resetting the simulation.
- FR-9: Relay copies must preserve the ciphertext and packet identity and decrement TTL during forwarding.
- FR-10: A packet reaching TTL zero must not be forwarded further.
- FR-11: Internet-connected bridge devices must collect held packets and upload them to the backend.

### Bridge and backend ingestion

- FR-12: The backend must expose a conceptual bridge-ingest operation for packet delivery.
- FR-13: The backend must authenticate the bridge and record the source identity and hop count.
- FR-14: Ingestion must validate the packet envelope before cryptographic processing.
- FR-15: The server must hash the ciphertext with SHA-256 and claim that hash as a distributed idempotency key.
- FR-16: Concurrent or repeated delivery of the same ciphertext must settle only once.
- FR-17: The server must decrypt the RSA-wrapped AES key and AES-GCM ciphertext.
- FR-18: AES-GCM authentication failure, malformed encoding, and decryption failure must reject the packet.
- FR-19: The server must verify the Ed25519 signature on the instruction.
- FR-20: The server must validate amount, account identities, timestamp freshness, nonce uniqueness, and replay constraints.

### Settlement and transactions

- FR-21: Valid instructions must perform a debit and credit atomically.
- FR-22: Insufficient balance must create a rejected transaction outcome without changing balances.
- FR-23: Unknown accounts, invalid amounts, stale instructions, and future-dated instructions must be rejected with a reason.
- FR-24: A successful final transaction must identify sender, receiver, amount, instruction nonce, packet hash, bridge, and settlement time.
- FR-25: Packet delivery acknowledgement and final settlement status must be exposed separately.

### Accounts and dashboard

- FR-26: The system must expose account information and transaction history.
- FR-27: The dashboard must display payment status, mesh state, bridge activity, account balances, and recent outcomes.
- FR-28: Real-time updates should reflect mesh transfers, bridge uploads, ingestion outcomes, and settlement changes.

## Non-Functional Requirements

| Category | Requirement |
|---|---|
| Security | Secrets and private keys must not be stored in source, browser storage, or packet plaintext. |
| Confidentiality | Payment details must be encrypted in mesh packets. |
| Integrity | AES-GCM and Ed25519 must detect ciphertext and signature tampering. |
| Identity | Bridge, sender, and server identities must be verifiable through the planned trust model. |
| Consistency | Settlement must use atomic MongoDB transactions in a replica-set deployment. |
| Coordination | Redis SETNX-style claims must provide distributed duplicate protection. |
| Durability | MongoDB, not Redis, is the durable source of truth for settlement and idempotency evidence. |
| Availability | The mesh and client queue must continue operating when internet is unavailable. |
| Reliability | Bridge retries must be safe because duplicate delivery is detected and recorded. |
| Interoperability | OpenAPI documents all HTTP boundaries. |
| Testability | Jest and Supertest must cover unit, API, duplicate, tampering, and concurrency scenarios. |
| Observability | Outcomes and security rejections must have structured logs and dashboard-visible state. |
| Usability | The dashboard must clearly distinguish queued, forwarded, uploaded, acknowledged, settled, rejected, and expired states. |
| Maintainability | TypeScript, shared domain types, and a monorepo must keep boundaries explicit. |
| Deployment | Docker and Docker Compose must provide MongoDB, Redis, server, and client development services. |
| Data integrity | Amounts must use exact decimal handling and account balances must not become negative. |

## State Model

### Payment instruction states

- `CREATED`
- `SIGNED`
- `ENCRYPTED`
- `QUEUED`
- `DISCARDED` (for policy, expiry, or TTL exhaustion)

### Mesh delivery states

- `INJECTED`
- `FORWARDING`
- `RELAYED`
- `HELD_BY_BRIDGE`
- `UPLOAD_PENDING`
- `UPLOAD_ACKNOWLEDGED`
- `UPLOAD_FAILED`
- `TTL_EXPIRED`

`UPLOAD_ACKNOWLEDGED` is delivery-layer evidence only.

### Backend processing states

- `RECEIVED`
- `IDEMPOTENCY_CLAIMED`
- `DUPLICATE`
- `DECRYPTED`
- `SIGNATURE_INVALID`
- `VALIDATION_FAILED`
- `PROCESSING`
- `SETTLEMENT_CONFIRMED`
- `SETTLEMENT_REJECTED`

### Final transaction states

- `SETTLED`
- `REJECTED`

## Acceptance Conditions

- One ciphertext delivered concurrently from multiple bridges creates one settlement.
- A modified ciphertext cannot be decrypted and settled.
- A valid instruction with a bad Ed25519 signature cannot settle.
- A stale or future-dated instruction is rejected.
- TTL zero prevents further forwarding.
- Insufficient funds do not debit or credit accounts.
- MongoDB transaction rollback leaves sender and receiver unchanged if a ledger operation fails.
- A bridge upload response is not treated as settlement success.

# SyncPay System Architecture

## Architectural Style

SyncPay is a TypeScript monorepo with a React presentation application and an Express backend. The system uses explicit domain, security, communication, data, and coordination boundaries rather than embedding payment logic in controllers or UI components.

## Layer Responsibilities

| Layer | Responsibility | Communication |
|---|---|---|
| Presentation | User actions, mesh/device visualization, account and transaction views. | REST for commands and queries; Socket.IO for state updates. |
| API | HTTP validation, authentication context, DTO mapping, and endpoint routing. | Calls business services; never mutates MongoDB directly. |
| Business logic | Payment, packet, bridge, validation, idempotency, account, and settlement orchestration. | Uses security, data, Redis, and notification abstractions. |
| Security | Key management, Ed25519 signatures, hybrid encryption, and cryptographic validation. | Receives canonical domain data and returns verified or rejected outcomes. |
| Data | MongoDB persistence and Redis coordination. | MongoDB is durable; Redis provides distributed short-lived coordination. |
| Communication | Mesh simulation, bridge transport, Socket.IO, and HTTP delivery. | Transfers packets and backend notifications without defining ledger semantics. |

## Major Services

- **Payment service** creates instructions and manages payment status.
- **Cryptography service** encrypts, decrypts, signs, verifies, and hashes.
- **Device identity service** registers devices and manages signing keys and trust metadata.
- **Mesh simulation service** injects packets and applies gossip and TTL behavior.
- **Packet management service** persists queue state and retries delivery.
- **Bridge ingestion service** orchestrates upload verification, decryption, validation, and settlement.
- **Validation service** checks schema, freshness, accounts, amounts, sender identities, and replay constraints.
- **Idempotency service** atomically claims packet hashes in Redis and records durable evidence.
- **Settlement service** performs atomic debit/credit operations.
- **Account service** provides account and balance queries.
- **Transaction service** persists and returns ledger outcomes.
- **Notification/realtime service** publishes dashboard events through Socket.IO.

## Trust Boundaries

1. The sender and bridge run outside the backend trust boundary.
2. The backend private RSA key and server signing identity are trusted server resources.
3. Relays carry routing metadata and ciphertext but must not learn instruction plaintext.
4. MongoDB settlement operations run inside the server trust boundary.
5. Redis coordination data is not a source of financial truth.

## Processing Sequence

1. The client creates and validates a canonical PaymentInstruction.
2. Device identity signing produces an Ed25519 signature.
3. The cryptography service generates AES-256-GCM key and IV values, encrypts the instruction, wraps the AES key with RSA-OAEP-SHA-256, and adds a ciphertext hash.
4. The mesh packet is queued locally and injected into a simulated mesh.
5. Relays copy packets and decrement TTL.
6. A bridge uploads the packet and receives a transport acknowledgement.
7. The backend records the BridgeUpload and claims the ciphertext hash.
8. The server decrypts and verifies the Ed25519 signature.
9. Validation checks account, amount, freshness, nonce, and replay constraints.
10. Settlement atomically updates balances and creates a Transaction.
11. Redis/MongoDB results and Socket.IO notifications update the dashboard.

The delivery acknowledgement is issued at bridge upload time. The Transaction state is created only after backend processing.

## Failure Handling

- Redis unavailable: new ingestion claims should fail safely rather than risk duplicate settlement.
- Decryption failure: reject and retain no balance mutation.
- Signature failure: reject before settlement.
- MongoDB transaction failure: roll back all account changes and return processing failure.
- Bridge retry: Redis and MongoDB duplicate evidence prevent second settlement.
- Network interruption: packets remain in the local queue and can be retried.

## Deployment Topology

The development and demonstration deployment contains a client, Express server, Redis, and a replica-set-capable MongoDB. Docker Compose provides process orchestration. CI runs tests and builds through GitHub Actions. A production deployment is outside the current scope.

# SyncPay Phase 1

## Phase Objective

Phase 1 establishes the problem definition, requirements, actors, lifecycle, architecture, security model, data model, API surface, and technology decisions for SyncPay. It does not implement application functionality.

## Problem Understanding

Conventional online payment workflows require an internet connection for payment instruction submission and account settlement. SyncPay demonstrates deferred processing: a sender creates and cryptographically protects an instruction offline, nearby simulated devices relay a packet using TTL-limited gossip, and an internet-connected bridge uploads it for backend validation and settlement.

Mesh propagation adds delivery options without giving relay devices authority. It cannot provide a live account balance or prevent two distinct offline instructions from spending the same stale balance.

## Original Repository Analysis

The original `perryvegehan/UPI_Without_Internet` repository is a Java 17/Spring Boot/Maven demonstration using:

- Spring Data JPA and H2.
- Thymeleaf and REST controllers.
- RSA-2048 OAEP-SHA-256 and AES-256-GCM hybrid encryption.
- SHA-256 ciphertext hashing.
- TTL-based software mesh forwarding.
- `ConcurrentHashMap.putIfAbsent` as an in-process idempotency claim.
- A settlement service for debit and credit.
- Concurrency and ciphertext-tampering tests.

Important findings include:

- Hybrid encryption authenticates ciphertext integrity but does not authenticate sender identity.
- A packet ID is mutable and therefore not an appropriate idempotency key.
- The reference use of in-memory idempotency is local to one JVM instance.
- The reference does not provide Ed25519 sender signatures.
- The bridge identity is only a header or demo value and is not a strong bridge authentication mechanism.
- TTL is hop-based, not an absolute delivery deadline.
- The original H2/JPA transaction and optimistic locking are suitable for demonstration but not distributed coordination.

A local `UPI_Without_Internet/` reference repository copy is present and is excluded by the root `.gitignore`. It was inspected and remained unchanged. No local `sync.py` was found. No reference source was copied into the SyncPay implementation or documentation by value beyond the architectural findings in these documents.

## Target Architecture

SyncPay is a TypeScript monorepo containing a React client and Express server. MongoDB is the durable source of truth, Redis provides distributed duplicate claims, and Socket.IO exposes realtime dashboard updates.

The architecture uses presentation, API, business, security, data, and communication layers. C4 context, container, component, and lifecycle views are maintained under `docs/architecture/diagrams/`.

## Major Components

- Payment, cryptography, and device identity services.
- Mesh, packet, and bridge ingestion services.
- Validation and idempotency services.
- Settlement, account, and transaction services.
- Notification/realtime service.
- React dashboard.

## Payment Lifecycle

The sender creates a canonical instruction, Ed25519 signs it, generates an ephemeral AES-256 key and IV, encrypts it with AES-GCM, and RSA-OAEP encrypts the session key. The resulting packet is queued and propagated through TTL-limited simulated relays.

A bridge upload is transport acknowledgement only. The backend separately hashes ciphertext, claims it in Redis, decrypts and verifies it, validates replay constraints, and atomically settles in MongoDB. The final Transaction is distinct from the instruction, packet, and upload.

## Security Architecture

The planned cryptographic core preserves the reference hybrid encryption and adds Ed25519. RSA does not prove sender identity; Ed25519 does, when public-key trust is established. AES-GCM detects ciphertext tampering. SHA-256 supports duplicate detection.

STRIDE analysis covers spoofing, tampering, repudiation, disclosure, denial of service, and privilege elevation. Offline double-spending remains a fundamental residual limitation requiring reservations or reconciliation beyond packet idempotency.

## Database and API Decisions

Conceptual data entities include User, Account, Device, PaymentInstruction, MeshPacket, Transaction, IdempotencyRecord, and BridgeUpload. MongoDB must run as a replica set because atomic settlement requires transactions. Redis coordinates short-lived claims; MongoDB remains authoritative.

The API surface is documented conceptually and separated into payment, identity, mesh, bridge, account, transaction, and health operations. OpenAPI implementation remains Phase 3 scope.

## Technology Choices

TypeScript, React, Express, MongoDB/Mongoose, Redis, Socket.IO, Node.js Crypto, Jest/Supertest, Docker Compose, GitHub Actions, and a monorepo are accepted for the planned Level 1 system. Major trade-offs are recorded in four ADRs.

## Scope Boundaries

- **Level 1:** complete software simulation in the MERN stack.
- **Level 2:** future native/mobile real Bluetooth or Wi-Fi Direct communication.
- **Level 3:** future authorized financial infrastructure and regulatory settlement.

No frontend, backend, database, cryptographic, mesh, or API implementation was created during this phase.

## Known Technical Challenges

- Offline double-spending and stale balances.
- Distributed duplicate claim and durable processing consistency.
- Sender key registration and revocation.
- Bridge authentication.
- Atomic MongoDB settlement.
- Key lifecycle and private key protection.
- TTL/queue expiry semantics.
- Database, Redis, and backend failure recovery.

## Phase 2 Prerequisites

Before implementation starts, the Phase 2 instructions must confirm repository scaffolding and package conventions. The implementation also requires:

- Node.js and package tooling.
- Docker-compatible MongoDB replica-set and Redis setup.
- Shared TypeScript domain contracts.
- Test configuration for Jest and Supertest.
- Explicit key-generation or key-registration assumptions.

## Phase Completion Status

Phase 1 documentation is complete. Architecture and security views have been reviewed for internal consistency. Final Git status and commit history are recorded in `result.md`.

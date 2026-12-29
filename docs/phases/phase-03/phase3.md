# SyncPay Phase 3: Database Design and API Contracts

## Objective

Establish a buildable Mongoose data foundation, shared public TypeScript contracts, explicit lifecycle definitions, formal OpenAPI contracts, and focused validation tests. This phase describes boundaries and persistence constraints; it does not implement business operations.

## Architecture constraints preserved

- MongoDB is the durable source of financial truth; Redis is coordination only.
- Ledger amounts and balances use integer minor units.
- Payment intent, packet transport, bridge upload, and final transaction remain distinct.
- MongoDB multi-document transactions on a replica set are required for later atomic debit/credit and transaction creation.
- No plaintext password, private key, or authentication token is modeled.
- Existing React, Express, pnpm workspace, strict TypeScript, and preserved reference-folder setup remain unchanged.

## Phase 3 deliverables

1. Eight Mongoose models with validators, references, timestamps, and explicit indexes.
2. Independently buildable shared contracts and state transition definitions.
3. OpenAPI 3.1 specification at `docs/openapi/openapi.yaml`.
4. Database and state-machine architecture documentation.
5. Schema, index, state, export, and OpenAPI validation tests.
6. This phase brief and a separate execution result.

## Out of scope

No authentication implementation, controllers, business routes, settlement logic, cryptographic operations, mesh/gossip, bridge ingestion, idempotency execution, or frontend payment functionality is introduced.

## Verification commands

Run the Phase 2 pnpm checks plus targeted OpenAPI formatting/validation. Docker-dependent replica-set runtime checks must be reported separately and must not be claimed without a working Docker environment.

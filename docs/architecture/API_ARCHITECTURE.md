# SyncPay Planned API Architecture

The formal contract is defined in [the OpenAPI 3.1 specification](../openapi/openapi.yaml). This document retains the conceptual routes; Phase 3 does not implement their business operations.

| Area | Method | Proposed route | Purpose |
|---|---|---|---|
| Payment | POST | `/api/payments` | Create a signed/encrypted payment instruction and queue it locally. |
| Payment | GET | `/api/payments/:instructionId` | Return instruction and delivery/processing status. |
| Identity | POST | `/api/devices/register` | Register a device and exchange public identity metadata. |
| Identity | GET | `/api/devices/:deviceId` | Return device status and public identity metadata. |
| Mesh | GET | `/api/mesh/state` | Return devices and packet distribution state. |
| Mesh | POST | `/api/mesh/gossip` | Execute one simulated gossip round. |
| Mesh | POST | `/api/mesh/reset` | Reset the demonstration mesh. |
| Bridge | POST | `/api/bridge/ingest` | Upload a MeshPacket for backend processing. |
| Bridge | GET | `/api/bridge/uploads/:uploadId` | Return transport acknowledgement and backend outcome. |
| Accounts | GET | `/api/accounts` | Return account summaries for authorized dashboard users. |
| Accounts | GET | `/api/accounts/:accountId` | Return account details and balance. |
| Transactions | GET | `/api/transactions` | Return filtered transaction history. |
| Transactions | GET | `/api/transactions/:transactionId` | Return final Transaction outcome. |
| Health | GET | `/health/live` | Report process liveness. |
| Health | GET | `/health/ready` | Report MongoDB and Redis readiness. |

## Response Responsibilities

- Payment creation returns a payment identifier and initial delivery state.
- Payment status combines instruction, packet, upload, processing, and final transaction state without conflating them.
- Bridge ingestion returns acknowledgement plus backend ingestion outcome where available.
- Mesh commands return the resulting simulation state.
- Account responses expose only approved dashboard fields.
- Transaction responses expose final settlement or rejection, never an intermediate cryptographic claim.

## Security and Validation

The bridge ingestion boundary must validate body shape, bridge identity, packet metadata, ciphertext format, signature, freshness, replay state, and settlement eligibility. Authentication, authorization, and rate limiting are required in implementation; no endpoint should be considered trusted solely because it is reachable inside Docker Compose.

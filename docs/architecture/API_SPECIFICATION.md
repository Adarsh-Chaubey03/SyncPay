# SyncPay API Specification

The normative contract is [OpenAPI 3.1](../openapi/openapi.yaml). It describes a planned HTTP surface only; Phase 3 does not add authentication, controllers, payment routes, settlement endpoints, or operational API implementations.

## Contract boundaries

- Successful responses use `{ ok: true, data, meta }`; failures use `{ ok: false, error, meta }`.
- MongoDB `ObjectId`, Mongoose documents, and persistence-only fields are not exposed. Public IDs are opaque strings.
- Monetary amounts are integer minor units with an ISO 4217-style three-letter currency code.
- `POST /api/bridge/ingest` returns transport receipt acknowledgement only. Payment status and transactions are separate resources.
- Bearer auth is a contract placeholder. The session endpoint accepts an opaque delegated identity assertion; the identity provider and token issuer are intentionally unspecified and no credential is persisted by the models.
- Bridge uploads require bridge-scoped bearer authorization. The caller-supplied payload does not select the authenticated bridge identity.

## Endpoint inventory

| Method and path                         | Purpose                                                  | Auth                            |
| --------------------------------------- | -------------------------------------------------------- | ------------------------------- |
| `POST /api/auth/sessions`               | Exchange a delegated assertion for a bearer session.     | Public assertion submission     |
| `POST /api/users`                       | Register a user profile.                                 | Public; abuse controls required |
| `POST /api/devices/register`            | Register a device and non-secret public-key metadata.    | Bearer                          |
| `GET /api/devices/{deviceId}`           | Read authorized device metadata.                         | Bearer                          |
| `GET /api/accounts`                     | List caller-visible accounts.                            | Bearer                          |
| `GET /api/accounts/{accountId}`         | Read one authorized account summary.                     | Bearer                          |
| `POST /api/payments`                    | Submit a payment intent contract.                        | Bearer                          |
| `GET /api/payments/{instructionId}`     | Read intent status and related transaction if available. | Bearer                          |
| `GET /api/transactions`                 | Read a caller-authorized, cursor-paginated history.      | Bearer                          |
| `GET /api/transactions/{transactionId}` | Read one authorized final ledger outcome.                | Bearer                          |
| `POST /api/bridge/ingest`               | Submit opaque packet envelopes and record receipt.       | Bridge bearer                   |
| `GET /api/bridge/uploads/{uploadId}`    | Read upload processing status.                           | Bridge bearer                   |
| `GET /health/live`                      | Process liveness.                                        | Public                          |
| `GET /health/ready`                     | Dependency readiness.                                    | Public                          |

Request/response schemas, status codes, security requirements, validation errors, and security notes are defined per operation in the OpenAPI file. Authentication provider selection, token lifecycle, authorization policy, and rate limits remain implementation decisions for a later phase.

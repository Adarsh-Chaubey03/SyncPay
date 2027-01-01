# SyncPay API Architecture

The implemented HTTP contract is [OpenAPI 3.1](../openapi/openapi.yaml). Routes
are REST-based; the dashboard refreshes mesh and ledger state through polling.
No radio transport, UPI/NPCI connection, or real-money transfer is implemented.

| Area                          | Implemented routes                                                                                                                                                                                                                 | Responsibility                                                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Crypto and payment validation | `GET /api/crypto/rsa-public-key`, `POST /api/payments/process`                                                                                                                                                                     | Publish the active RSA public key and verify/persist signed encrypted instructions.                                             |
| Device key registration       | `POST /api/devices/register`                                                                                                                                                                                                       | Register a demo Ed25519 public key; unavailable in production.                                                                  |
| Offline demo send             | `POST /api/demo/send`                                                                                                                                                                                                              | Validate the encrypted instruction against its simulated sender, persist through the existing processor, and inject the packet. |
| Mesh simulation               | `/api/mesh/devices`, `/api/mesh/devices/{deviceId}`, peer links, `/api/mesh/packets/{packetId}/inject`, `/api/mesh/gossip-rounds`, `/api/mesh/state`, `/api/mesh/bridges/{deviceId}/collect`, `/api/mesh/flush`, `/api/mesh/reset` | Manage process-local topology, forward persisted encrypted packets, collect them at bridges, and start ingestion.               |
| Bridge ingestion              | `POST /api/bridge/ingest`, `POST /api/bridge/uploads`, `GET /api/bridge/uploads/{uploadId}`                                                                                                                                        | Authenticate the development bridge, record packet results, and run deferred validation and MongoDB settlement.                 |
| Demo ledger                   | `GET /api/accounts`, `GET /api/accounts/{accountId}`, `GET /api/transactions`                                                                                                                                                      | Read demo balances and transaction history from MongoDB; development-only.                                                      |
| Status and health             | `/api/status/instructions/{instructionId}`, `/api/status/packets/{packetId}`, `/health`, `/health/live`, `/health/ready`                                                                                                           | Read persisted processing/transport results and report service readiness.                                                       |

## Trust boundaries

- Ed25519 signing keys stay in the browser's IndexedDB. Only public key metadata
  is registered with the server.
- Payment envelopes use RSA-OAEP-256 to wrap an AES-256-GCM key. The server
  validates the envelope, fingerprint, ciphertext hash, signature, device
  ownership, nonce, expiry, and account constraints before durable acceptance.
- The bridge receives encrypted references. The existing payment processor
  validates them again before settlement.
- MongoDB is authoritative for instructions, packets, replay/idempotency
  records, accounts, uploads, and transactions. Debit and credit are committed
  in a MongoDB transaction. Redis is optional coordination only.
- Mesh topology and peer links are process-local. MongoDB stores packet movement
  metadata; a server restart resets the topology to the default demo network.
- Demo and bridge routes are not mounted in production. The development bridge
  token is not a production authentication mechanism. User authentication and
  real bridge identity provisioning remain outside this simulation.

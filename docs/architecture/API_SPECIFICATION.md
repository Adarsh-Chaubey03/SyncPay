# SyncPay API Specification

The normative contract is [OpenAPI 3.1](../openapi/openapi.yaml), which lists the
HTTP routes implemented by the server.

## Contract boundaries

- Amounts are integer minor units with an uppercase three-letter currency code.
- The browser creates and signs the canonical instruction and encrypts it with
  RSA-OAEP-256 and AES-256-GCM. The server receives no plaintext PIN or
  unencrypted instruction from the dashboard.
- `POST /api/demo/send` validates the signed encrypted payload and durably
  accepts it before mesh injection. A `202` means packet injection, not
  settlement.
- Bridge ingestion revalidates the encrypted instruction. Its packet result
  distinguishes accepted, rejected, duplicate, and retryable outcomes.
- `SETTLED` means the MongoDB transaction committed the debit, credit, and
  transaction record atomically. Mesh delivery and upload receipt alone never
  imply settlement.
- MongoDB is authoritative. Redis coordinates concurrent work but is not
  required for financial correctness.

## Development and production

The interactive dashboard, simulated mesh operations, account/transaction demo
reads, bridge endpoints, and demo account seeding are development-only.
Development bridge requests require both the configured bearer token and
`X-SyncPay-Bridge-Device-Id`; the client-side default is a public local demo
credential, not a secret. These endpoints are not mounted in production.

User authentication, production device registration, bridge provisioning, and
UPI/NPCI or real-money processing are not implemented. The public-key endpoint, cryptographic payment validation endpoint, and health
routes do not claim those capabilities. Payment and packet outcomes are visible
through bridge upload results, mesh state, and transaction history; dedicated
status endpoints are not currently implemented.

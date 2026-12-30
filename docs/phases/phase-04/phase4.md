# SyncPay Phase 4: Cryptographic Foundation

## Objective

Implement canonical Ed25519 instruction signing, RSA-OAEP/AES-256-GCM hybrid envelopes, backend verification, durable nonce replay protection, and encrypted-packet persistence.

## Implemented boundaries

- `apps/server/src/crypto/` owns canonicalization, signing verification support, envelope encryption/decryption, RSA key loading, and backend instruction processing.
- `apps/client/src/crypto/` provides development browser identity/signing/envelope helpers and IndexedDB private-JWK storage.
- MongoDB stores Ed25519 public metadata and signing metadata only.
- MongoDB stores encrypted envelopes and SHA-256 fingerprints.
- The unique replay scope is `(signingDeviceId, nonce)`. Expired records are retained and replay evidence is not TTL-deleted.
- No settlement, debit/credit, mesh gossip, bridge ingestion, or UI payment flow is implemented.

## Verification endpoints

- `GET /api/crypto/rsa-public-key`
- `POST /api/devices/register`
- `POST /api/payments/process`

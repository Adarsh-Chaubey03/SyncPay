# SyncPay Security Architecture and Threat Model

## Cryptographic Architecture

### Hybrid encryption

1. Generate a cryptographically secure 256-bit AES key and 96-bit random IV for each packet.
2. Sign the canonical PaymentInstruction with the sender's Ed25519 private key.
3. Serialize the instruction and signature, then encrypt it with AES-256-GCM.
4. Encrypt the AES session key with the backend RSA-2048 public key using OAEP-SHA-256.
5. Package the encrypted AES key, IV, ciphertext, and GCM tag as the MeshPacket ciphertext envelope.
6. Generate a SHA-256 hash of the complete ciphertext for duplicate detection.
7. The backend decrypts the AES key with the RSA private key, then decrypts and authenticates the AES-GCM ciphertext.

AES-GCM provides confidentiality and ciphertext integrity. RSA-OAEP protects the per-packet AES key. Ed25519 proves instruction authorship to a verifier that trusts the sender public key. The separate signature is not implied by encryption alone.

## Key Responsibilities

| Key or identity | Owner | Responsibility |
|---|---|---|
| Sender Ed25519 private key | Sender device | Sign instructions; never leave the device. |
| Sender Ed25519 public key | Backend/device registry | Verify sender signatures. |
| Server RSA-2048 private key | Backend/KMS/HSM in deployment | Decrypt AES session keys. |
| Server RSA-2048 public key | Registered sender devices | Wrap AES session keys. |
| Ephemeral AES-256 key | Crypto operation | Encrypt one instruction only. |
| AES-GCM IV | Crypto operation | Unique random nonce for the ciphertext. |

Ephemeral AES keys and IVs must be generated with a cryptographically secure random generator. AES-GCM IV reuse with the same key is prohibited. Phase 1 does not implement key storage; production key management remains a future prerequisite.

## Trust Boundaries

- A relay is untrusted for instruction contents and is not a settlement authority.
- A bridge is trusted only for transport identity and packet delivery; it cannot prove financial validity.
- MongoDB and Redis are server-side infrastructure boundaries.
- Sender public keys require a trustworthy registration or key-distribution mechanism.
- The backend RSA private key is trusted for decrypting instructions; it must not be embedded in source or distributed to clients.

## STRIDE Threat Model

| Threat | Description | Potential impact | Planned mitigation | Residual limitation |
|---|---|---|---|---|
| Spoofing | Attacker impersonates a sender or bridge. | Unauthorized instructions or false upload attribution. | Ed25519 signatures, authenticated device registration, bridge credentials and mutual TLS in future deployment. | Demo trust bootstrap and key revocation can be incomplete. |
| Tampering | Relay modifies outer metadata or ciphertext. | Packet corruption or routing confusion. | SHA-256 ciphertext hash and AES-GCM authentication; validate packet fields. | Outer packet metadata can still affect routing and TTL. |
| Repudiation | Sender later denies creating an instruction. | Dispute about authorization. | Durable signature, canonical instruction bytes, nonce, and timestamp. | Signatures do not prove a holder is authorized to spend unless key governance is strong. |
| Information disclosure | Intermediary or attacker reads payment details. | Privacy loss and financial targeting. | AES-256-GCM encryption; relay data minimization. | Traffic metadata and packet timing may leak observability information. |
| Denial of service | Flooded packets, gossip traffic, or uploads exhaust resources. | Lost availability and queue growth. | TTL, envelope limits, rate limits, queue bounds, and validation before expensive work. | Final production anti-abuse controls remain outside the simulation. |
| Elevation of privilege | Compromised bridge or relay gains backend authority. | Malicious ingestion or settlement attempts. | Least-privilege bridge identity, signature verification, and server-side account authorization. | A fully compromised bridge cannot be distinguished from a trusted bridge until credentials are revoked. |

## Replay and Offline Threats

### Sender impersonation

Ed25519 signature verification establishes that an instruction matches a registered sender public key, but encryption alone does not authenticate sender identity. The implementation must verify canonical signed fields and reject invalid or revoked keys.

### Replay and duplicate settlement

The SHA-256 ciphertext hash is the idempotency key. Redis should claim the hash atomically and MongoDB should retain durable processing evidence. Packet ID and outer metadata are not sufficient because relays can rewrite them.

### Offline double-spending

Idempotency prevents repeated delivery of one ciphertext from settling twice. It does not prevent distinct instructions from spending the same stale offline balance. Each instruction is individually valid, but sender-held balances and offline reservations are outside current synchronized account state.

The system requires one or more additional controls for stronger behavior:

- signed offline spending reservations;
- spending limits;
- backend conflict reconciliation;
- nonces and sequential instruction counters;
- account-level final reconciliation and reversal/hold policies.

These controls are documented limitations, not solved features in Level 1.

### Compromised keys

- A compromised sender signing key permits forged instructions until revoked.
- A compromised RSA private key permits reading instructions.
- A compromised AES key/IV pair only affects that packet.
- Key rotation and revocation are operational capabilities not fully represented in the simulation.

## Important Threat Scenarios

1. **Payment instruction tampering:** AES-GCM rejects a modified ciphertext before plaintext is accepted.
2. **Unauthorized payment creation:** Ed25519 and registered sender identity must reject unauthorized instructions.
3. **Sender impersonation:** Signature verification plus sender-key trust prevents a different key from claiming the sender identity.
4. **Replay attacks:** nonce, timestamp freshness, and idempotency records reject reuse or stale instructions.
5. **Duplicate settlement:** Redis claim plus MongoDB uniqueness prevents repeated balance mutation.
6. **Offline double-spending:** known residual limitation requiring reservations or reconciliation.
7. **Malicious relay:** relay may drop, delay, alter, duplicate, or inspect outer metadata but cannot forge a valid encrypted instruction or signature.
8. **Compromised bridge:** bridge credentials and backend validation limit damage but cannot prove a packet was created in good faith.
9. **Key compromise:** key rotation, revocation, and HSM/KMS controls are required for production.
10. **Database inconsistency:** MongoDB transaction rollback prevents partial balance updates.
11. **Network interruption:** local queue and retries preserve availability but may create stale instruction conflicts.
12. **Backend processing failure:** no ledger mutation without a confirmed final transaction; retries remain idempotent.

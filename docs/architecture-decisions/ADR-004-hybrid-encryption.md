# ADR-004: Preserve Hybrid Encryption and Add Ed25519

## Status

Accepted for Level 1.

## Context

The original implementation uses RSA-2048 OAEP-SHA-256 to wrap an AES-256-GCM session key and SHA-256 for ciphertext deduplication. It does not cryptographically sign the instruction.

## Decision

Preserve RSA-2048 OAEP-SHA-256 and AES-256-GCM. Add Ed25519 signatures for instruction authenticity and use SHA-256 only as a duplicate fingerprint.

## Rationale

- RSA is sufficient for wrapping the small ephemeral AES key.
- AES-GCM efficiently encrypts and authenticates the instruction.
- Ed25519 provides sender-authorship verification.
- SHA-256 identifies identical ciphertext delivery.
- Ephemeral AES keys and random IVs limit key reuse and replay exposure.

## Trade-offs

- Two cryptographic schemes add key and trust-management responsibilities.
- RSA and Ed25519 public-key distribution still requires authenticated device registration.
- Ed25519 signature verification does not solve offline double-spending or stale balances.
- Private server key lifecycle requires KMS/HSM controls in a production deployment.

## Consequences

Decryption and signature verification are separate gates. AES-GCM tampering rejection and Ed25519 authenticity must both be enforced before settlement.

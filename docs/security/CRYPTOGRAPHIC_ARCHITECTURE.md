# Cryptographic Architecture

## Identity and algorithms

- Signing identity: Ed25519.
- Backend asymmetric encryption: RSA-2048 with RSA-OAEP/SHA-256.
- Payload encryption: AES-256-GCM, 32-byte key, 12-byte IV, 16-byte authentication tag.
- Fingerprints: SHA-256.

Ed25519 private keys remain in the client. The backend stores the public PEM and fingerprint in `Device.publicKeyMetadata`. RSA private keys remain backend-only. Public RSA and Ed25519 keys are distributed as public data.

## Processing flow

1. The client canonicalizes the payment instruction.
2. It signs the canonical bytes with the device Ed25519 private key.
3. It generates a random 32-byte AES key and 12-byte IV.
4. It encrypts the signed instruction JSON with AES-256-GCM.
5. It wraps the AES key with RSA-OAEP/SHA-256.
6. It calculates the SHA-256 fingerprint over canonical JSON of the complete envelope fields.
7. The backend verifies the envelope fingerprint and RSA key identifier.
8. It decrypts the AES key, authenticates/decrypts ciphertext, parses the payload, verifies the Ed25519 signature, validates expiry/ownership, and durably consumes the nonce.

Decryption is never proof of sender identity. The Ed25519 signature is verified only after envelope authentication and account/device checks.

AAD binds `envelopeVersion`, `asymAlgorithm`, `symAlgorithm`, `rsaKeyId`, and `canonicalizationVersion`. IV, ciphertext, encrypted AES key, tag, and these AAD fields are included in the envelope fingerprint.

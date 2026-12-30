# Key Management

## Development

The server loads `SYNC_PAY_RSA_PRIVATE_KEY_PEM` and optionally `SYNC_PAY_RSA_PUBLIC_KEY_PEM`. `SYNC_PAY_RSA_KEY_ID` defaults to `syncpay-rsa-dev-1`. Development and test environments may generate ephemeral RSA-2048 keys when no private PEM is configured. Ephemeral private keys are not written to Git or MongoDB.

Mounted PEM files or environment variables are suitable for local simulation only. Environment variables do not provide production-grade secret isolation.

Ed25519 private keys are stored in the browser experiment in IndexedDB in development. They are extractable JWK data and remain vulnerable to XSS, malicious JavaScript, browser compromise, and IndexedDB extraction. This is not a production key-storage claim.

## Distribution

Clients obtain the RSA public key from `GET /api/crypto/rsa-public-key`. Devices submit only Ed25519 public key PEM and metadata through device registration. Private keys are never accepted or returned by APIs.

## Rotation

Ed25519 devices record `keyId`; future key rotations can register a new key version and revoke old device identity. RSA envelopes carry `rsaKeyId`. During rotation, retain old private keys until old envelopes and replay evidence expire, while new clients receive the new public key. Revocation must be reflected by device status and key metadata before deployment.

## Production separation

Production must replace environment/IndexedDB storage with an HSM or KMS-backed signing/decryption provider, hardened browser key isolation where available, authenticated device registration, secret auditing, rotation policies, and access controls.

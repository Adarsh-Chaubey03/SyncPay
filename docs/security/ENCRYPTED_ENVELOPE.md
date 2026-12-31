# Encrypted Envelope

Version 1 contains:

- `envelopeVersion`
- `asymAlgorithm`
- `symAlgorithm`
- `rsaKeyId`
- `encryptedAesKeyBase64`
- `ivBase64`
- `ciphertextBase64`
- `authTagBase64`
- `canonicalizationVersion`

The AES key is random for every envelope and is wrapped using RSA-OAEP/SHA-256. The AES-IV pair is never reused for a same AES key because each envelope generates a new key and IV. GCM authenticates ciphertext and AAD. The SHA-256 fingerprint is calculated over canonical field JSON.

Validation checks supported versions and algorithms, base64 structure, 12-byte IV, 16-byte tag, 256-byte RSA-wrapped key, ciphertext bounds, and RSA key identifier. Authentication failures and RSA decryption failures return safe structured errors.

The envelope is persisted with `MeshPacket.encryptedEnvelope` and `MeshPacket.envelopeFingerprint`. Payloads are bounded and never replaced with decrypted payment JSON.

`ciphertextHash` is SHA-256 over only the decoded bytes represented by `ciphertextBase64`. The server independently recomputes it and rejects a request whose supplied hash differs. `envelopeFingerprint` is SHA-256 over compact UTF-8 JSON with the fields in this exact order: `envelopeVersion`, `asymAlgorithm`, `symAlgorithm`, `rsaKeyId`, `encryptedAesKeyBase64`, `ivBase64`, `ciphertextBase64`, `authTagBase64`, and `canonicalizationVersion`. No outer packet or lifecycle metadata participates. The server independently recomputes this fingerprint as well.

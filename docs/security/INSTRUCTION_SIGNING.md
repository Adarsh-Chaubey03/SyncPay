# Instruction Signing

## Canonicalization

Canonicalization version 1 is a length-prefixed byte encoding. Each signed field is encoded as a 4-byte unsigned big-endian byte length followed by UTF-8 bytes:

`instructionId`, `senderAccountId`, `recipientAccountId`, `amountMinor` decimal string, `currency`, `nonce`, `expiresAt` ISO-8601 string, `canonicalizationVersion` decimal string.

The canonicalizer rejects missing fields, unsafe/nonpositive amounts, non-uppercase three-letter currencies, sender/recipient equality, noncanonical expiry strings, nonce lengths outside 16–128 characters, and unsupported versions.

The Ed25519 signature covers exactly these canonical bytes. Signing metadata is encrypted in the signed payload and persisted after verification.

# Phase 5 Remediation Execution Result

## Status

Implemented the Phase 5 remediation on the local `phase-5-remediation` branch. No commit was created; changes are waiting for user approval before commit.

## Implemented

- Added the development-only client device registration flow. The browser sends the public Ed25519 key only, persists the registered device ID and key fingerprint after success, and allows safe retries after failure. The UI shows whether the local key is registered and explicitly does not claim that local queueing enables transmission.
- Defined account IDs as 1-128 ASCII letters, digits, or `.`, `_`, `:`, and `-`. The client and backend reject VPA-shaped values; no VPA resolver was added.
- Defined `ciphertextHash` as SHA-256 of decoded ciphertext bytes and `envelopeFingerprint` as SHA-256 of compact UTF-8 JSON with the ordered envelope fields. The process API request now carries both values, and the backend independently verifies both before persistence.
- Kept encrypted-envelope protocol version 1 unchanged because the hash values are metadata, not envelope fields.
- Enforced a positive integer instruction TTL of 1-900 seconds, with a 900-second default. The requested value controls signed expiry, and the server rejects expired or out-of-range signed lifetimes.
- Upgraded the offline queue database to schema version 2, preserving unique instruction and ciphertext indexes, adding a TTL index, and migrating existing local packet hashes once to decoded-ciphertext semantics. Packet/lifecycle writes remain atomic; DB handles close on success and failure; quota and unavailable-storage errors are explicit.
- Replaced full-queue expiry scans with expiry and TTL index cursors. Expiry is idempotent and updates the packet and payment lifecycle in one transaction.
- Enforced local and shared payment/transport transitions and documented that local queue persistence is not mesh injection, delivery, acknowledgement, or settlement.
- Updated the Phase 5 execution documentation, encrypted-envelope security documentation, OpenAPI request contract, and workspace formatting scope.
- Fixed the production registration test setup that caused the latest hosted CI run to fail: it now provides a matching test RSA keypair.

## Tests added or updated

- Client registration success, failure/retry, and private-key exclusion.
- Recipient Account ID validation; deterministic client/server hash vectors and metadata/ciphertext changes.
- Default/custom/invalid TTL and expired backend instruction handling.
- IndexedDB atomic/concurrent duplicate handling, ciphertext duplicate handling, abort, quota/unavailable storage, schema upgrade, indexed expiry, repeated expiry, and lifecycle transitions.
- Backend device registration validation/upsert, owner-scoped registered-device lookup, invalid signature and hash rejection, and account model validation.

## Validation results

- `npm exec --yes pnpm@10.20.0 -- lint` — passed.
- `npm exec --yes pnpm@10.20.0 -- typecheck` — passed.
- `npm exec --yes pnpm@10.20.0 -- test` — passed: 20 client tests and 38 backend tests; the shared package export smoke check also passed.
- `npm exec --yes pnpm@10.20.0 -- build` — passed for shared, client, and server.
- Prettier check for changed files — passed.
- Workspace `format:check` — did not pass because these untouched files already fail Prettier: `apps/server/src/app.ts`, `apps/server/src/crypto/rsa-key-manager.ts`, `apps/server/src/models/mesh-packet.model.ts`, and `docs/phases/phase-04/result.md`. They were not changed as unrelated scope.

## CI and infrastructure limitations

- The latest hosted CI run on `main` (`52820862420`) failed in the backend crypto test because a production app fixture omitted required RSA key environment values. The test fixture was corrected locally. Hosted CI was not rerun because this branch was not pushed.
- Client IndexedDB tests use `fake-indexeddb`; a real-browser transaction run was not performed.
- A local browser UI smoke check was attempted, but the available browser-debug tool could not launch because its bundled headless Chromium executable is absent. No browser download or dependency installation was authorized; the temporary Vite dev server was stopped.
- No live MongoDB replica-set transaction, rollback, or concurrent-processing integration test was run. The server tests mock model access for registration and pre-persistence verification; they do not establish database transaction behavior.

## Known limitations

- `/api/devices/register` remains unauthenticated in development and disabled in production. Caller-supplied `ownerUserId` is not production identity proof.
- Browser private-JWK storage is development-only; production authentication, secure key custody, and device recovery/revocation remain unimplemented.
- Pre-remediation MongoDB packet records are not migrated and may contain the old full-envelope hash value; deployments retaining those records need a controlled data migration.
- VPA resolution, mesh networking, packet delivery, bank settlement, and money transfer remain out of scope.

## Environment and Git

- Environment variables: none added or changed.
- Branch: `phase-5-remediation`, created from the latest `main`.
- Commit hashes: none; waiting for user commit approval.
- `main` was not modified; no merge or push was performed.

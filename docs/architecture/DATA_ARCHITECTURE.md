# SyncPay Conceptual Data Architecture

## Entities

### User

- **Purpose:** Represents a person associated with one or more accounts.
- **Important fields:** user ID, display name, status, created-at time, identity metadata.
- **Relationships:** A user owns one or more accounts and devices.
- **Constraints:** Identity and display fields are unique or validated according to application policy.
- **Indexes:** unique user ID and external identity fields.

No plain-text authentication secret or private key belongs in this entity.

### Account

- **Purpose:** Holds the simulated monetary balance for settlement.
- **Important fields:** account/VPA ID, owner ID, integer minor-unit balance, status.
- **Relationships:** Sender and receiver accounts are referenced by transactions.
- **Constraints:** Balance must remain non-negative and settlement must use integer minor units without floating-point arithmetic.
- **Indexes:** unique account/VPA ID; owner ID.

### Device

- **Purpose:** Represents a sender, relay, or bridge node.
- **Important fields:** device ID, public identity key, bridge capability, status, registration time, last seen time.
- **Relationships:** Holds local mesh packets and may submit bridge uploads.
- **Constraints:** Device ID is unique within its owner scope; private signing keys remain on the device.
- **Indexes:** unique owner + device ID; status/bridge capability for queries.

### PaymentInstruction

- **Purpose:** The canonical signed payment intent.
- **Important fields:** instruction ID/nonce, sender ID, receiver ID, amount, signing time, sender signature, instruction status.
- **Relationships:** Has one encrypted representation in a MeshPacket and may yield one final Transaction.
- **Constraints:** nonce is unique; amount is positive; signing time is within policy; signature is valid.
- **Indexes:** unique nonce and sender + signing-time index.

### MeshPacket

- **Purpose:** Delivery envelope for an encrypted instruction.
- **Important fields:** packet ID, TTL, created time, base64 ciphertext, queue/delivery status.
- **Relationships:** Contains or references one instruction ciphertext and may be copied among devices.
- **Constraints:** Packet ID is unique per original packet; ciphertext is non-empty; TTL is non-negative.
- **Indexes:** unique packet ID; created-time and delivery-state indexes.

### Transaction

- **Purpose:** Final ledger outcome for processed instructions.
- **Important fields:** transaction ID, instruction ID/nonce, packet hash, sender, receiver, amount, status, bridge, hop count, settled/rejected time.
- **Relationships:** references instruction, accounts, packet hash, and BridgeUpload evidence.
- **Constraints:** packet hash is unique for successful duplicate processing; status is settled or rejected.
- **Indexes:** unique packet hash for settled transactions and secondary indexes for sender, receiver, status, and time.

### IdempotencyRecord

- **Purpose:** Durable evidence that a ciphertext hash has been processed or claimed.
- **Important fields:** SHA-256 ciphertext hash, processing state, instruction/transaction ID, first claim time, outcome, expiry time.
- **Relationships:** references the MeshPacket and optional Transaction.
- **Constraints:** ciphertext hash is unique.
- **Indexes:** unique hash; expiry-time scan. Expiry is not replay protection and does not use a TTL deletion index.

### BridgeUpload

- **Purpose:** Records an attempted bridge delivery, separate from financial settlement.
- **Important fields:** upload ID, bridge/device ID, packet ID/hash, hop count, received time, acknowledgement time, outcome.
- **Relationships:** references MeshPacket and optional backend processing record/Transaction.
- **Constraints:** one record per delivery attempt should have a unique attempt ID.
- **Indexes:** bridge ID, packet hash, received time.

## Relationships

- A User owns one or more Accounts.
- A Device belongs to a User or is registered in the demo simulator.
- A PaymentInstruction is carried by one or more MeshPacket copies.
- BridgeUpload references a MeshPacket copy and records transport delivery.
- One ciphertext hash produces at most one durable settled Transaction.
- IdempotencyRecord preserves processing evidence.

## MongoDB and Redis

MongoDB is the durable source of truth. It stores accounts and Transactions and must support atomic multi-document settlement. MongoDB deployment must use a replica set, including local development, because standalone MongoDB does not support the required transactions.

Redis provides distributed coordination with a short-lived SETNX-style claim for SHA-256 ciphertext hashes. Redis records are cache/coordination state, not proof of final settlement. MongoDB idempotency evidence is also retained for durability and auditing.

## Consistency Rules

- Debit and credit must occur in the same MongoDB transaction as Transaction creation.
- A rollback must leave both account balances unchanged.
- Duplicate ciphertext delivery must not create a second Transaction or debit.
- Distinct offline instructions spending the same stale balance require additional offline reservation or reconciliation controls; idempotency cannot solve this problem.

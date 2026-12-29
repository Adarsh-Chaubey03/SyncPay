# SyncPay Data Flow

## Offline Payment Creation

```text
Sender UI
  -> canonical PaymentInstruction
  -> Ed25519 signature
  -> AES-256-GCM encryption
  -> RSA-2048-OAEP-SHA-256 wrapped AES key
  -> MeshPacket envelope
  -> local packet queue
```

The instruction, signature, and ciphertext are not all readable by every relay. Relays require only packet ID, TTL, creation time, and the ciphertext envelope for gossip.

## Mesh Propagation

```text
Sender device
  -> relay device A
  -> relay device B
  -> bridge device
```

Each forwarding step creates a mesh copy and decrements TTL. The packet ID supports relay deduplication. The ciphertext SHA-256 hash supports backend deduplication and must not be replaced by mutable outer packet metadata.

## Bridge Upload

```text
Bridge device
  -> POST packet envelope
  -> BridgeUpload record
  -> packet reception acknowledgement
```

Acknowledgement confirms delivery to the backend ingestion boundary. It does not confirm signature validation or final settlement.

## Backend Processing

```text
BridgeUpload
  -> SHA-256(ciphertext)
  -> Redis claim
  -> RSA decrypt AES key
  -> AES-GCM decrypt instruction
  -> Ed25519 signature verification
  -> schema/freshness/account/amount validation
  -> MongoDB transaction
  -> account debit + account credit
  -> Transaction record
  -> realtime notification
```

## Data Ownership

- **Device identity service**: public/device identity keys and registration state.
- **Packet management service**: local queue and delivery state.
- **MongoDB**: all durable records.
- **Redis**: distributed duplicate claims and transient coordination.
- **Dashboard**: derived views only.

## Consistency Boundary

The settlement debit and credit plus final Transaction create operation belongs in one MongoDB multi-document transaction. The idempotency claim should be coordinated around the processing operation, while MongoDB retains durable processing evidence. Redis must not be the only record that proves settlement occurred.

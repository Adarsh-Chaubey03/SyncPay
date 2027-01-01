# Software Mesh Simulation

## Scope and constraints

The mesh is a deterministic software simulation. It does not discover nearby devices or use Bluetooth, Wi-Fi Direct, NFC, or any radio transport. A simulated device is not an authenticated user or a verified cryptographic signing device.

The dashboard creates signed encrypted packets locally and sends them to
`POST /api/demo/send`. That route verifies the signing device and delegates
envelope validation and durable packet creation to the existing
`PaymentInstructionProcessor`; it does not accept plaintext payment fields.
The persisted packet then enters the mesh. The simulation also supports
injecting an already-persisted packet by ID for testing.

## Components and responsibilities

| Component                 | Responsibility                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SimulatedDeviceRegistry` | Process-local device metadata, availability, bridge capability, and undirected peer links. It does not store accounts or credentials.                              |
| `MeshSimulationService`   | Validate packet/device eligibility, perform deterministic gossip rounds, enforce mesh lifecycle, collect bridge-held packet references, and emit safe result DTOs. |
| `MeshPacket` model        | Durable packet identity, encrypted envelope, lifecycle, hop/TTL values, simulation source/holders, forwarding event history, and bridge collection identifiers.    |
| Mesh routes               | Validate HTTP input, call the simulation service, and map domain errors to HTTP responses. They contain no propagation logic.                                      |
| `BridgeIngestionService`  | Revalidate bridge packets and settle eligible instructions with MongoDB transactions; Redis is coordination-only.                                                  |
| React dashboard           | Expose simulation controls and display devices, peer links, packet hops, remaining TTL, bridge holdings, and failures. API polling is used for refreshed state.    |

No separate worker, broker, microservice, or realtime dependency is needed. The repository has no Socket.IO server or client dependency, so Phase 6 uses explicit REST requests and polling instead of adding Socket.IO to this phase.

## Data ownership and persistence

Device and peer configuration is held in an in-memory registry scoped to one server process. A server restart clears simulated devices and links; callers must register them again. This follows ADR-003 and keeps simulation topology independent from production `Device` identity.

The MongoDB `MeshPacket` remains the durable packet record. Its simulation subdocument stores:

- The source device ID.
- A set of device IDs that currently hold the packet.
- Forwarding records with deterministic event ID, source/target device IDs, hop count, remaining TTL, and timestamp.
- Bridge IDs that have collected the packet.

The simulation record contains no plaintext instruction. Packet envelopes and fingerprints remain unchanged. Packet history is an append-only event record for this bounded simulation; no backend processing or settlement state is added.

## Service interfaces

`SimulatedDeviceRegistry` provides registration, availability updates, peer connect/disconnect, and deterministic listing. Connections are symmetric. A target must exist and be available before a delivery is attempted.

`MeshPacketRepository` provides packet lookup and a single atomic conditional forwarding operation. The operation matches the expected packet state, current holder, positive TTL, and absence of the deterministic forwarding event. It adds the receiver and event, increments `hopCount`, decrements `ttlRemaining` exactly once, and writes the resulting status in one MongoDB update. A failed conditional update is treated as a concurrent or duplicate no-op, not as a second delivery.

`MeshSimulationService` composes those interfaces. A round sorts source and peer IDs for reproducibility, skips bridge devices as forwarding sources, unavailable peers and existing holders (including the immediate sender), and returns per-event outcomes. It checks the referenced instruction's absolute `expiresAt` independently of hop TTL.

Bridge collection returns encrypted packet references and metadata only.
`POST /api/mesh/flush` submits those references through the same bridge ingestion
service as the bridge API. The service validates signature, freshness, replay
state, account constraints, and packet integrity, then performs debit, credit,
and transaction-record writes in one MongoDB transaction. Upload/packet
transport states remain distinct from final settlement status.

## Lifecycle and TTL

- Injection associates the existing packet with an available source device; packet status remains `INJECTED`.
- A successful non-bridge delivery records one forwarding event and moves the packet to `RELAYED`.
- A successful delivery to an available bridge records the event and moves the packet to `HELD_BY_BRIDGE`. A bridge is a collection endpoint, not a relay: it never forwards a packet to its peers. Reaching one bridge does not terminate other relay branches. The simulation continues processing the remaining non-bridge holders and can deliver the same packet to multiple reachable bridges; each bridge can collect its own encrypted reference once. Additional bridge deliveries preserve the `HELD_BY_BRIDGE` status while recording another forwarding event. The packet-wide TTL is consumed once per successful forwarding event, including deliveries to bridges.
- A packet at hop TTL zero is never forwarded. If a final successful relay delivery consumes its last hop, the packet is marked `TTL_EXPIRED`; an available bridge can still hold a packet delivered to it by the final hop for collection.
- An absolute instruction expiry is checked against the referenced `PaymentInstruction.expiresAt` before forwarding or collection. Expiry never replenishes hop TTL.
- Collection records the bridge as having collected the packet. It leaves mesh status at `HELD_BY_BRIDGE`; collection is neither upload nor acknowledgement.
- Reset restores the default in-memory topology and clears movement metadata only for active packets. It never restores consumed TTL or changes terminal packet, account, or transaction history.
- Duplicate injection and duplicate forwarding are idempotent. Forward event ID is derived from packet ID, source device, and target device; a device can hold a given packet only once.

The existing `MESH_PACKET_TRANSITIONS` map remains authoritative. The repository's atomic predicate prevents competing requests from applying the same event twice. Each event's conditional update is a single-document atomic write; Phase 6 does not claim MongoDB multi-document transaction coverage.

## HTTP surface

- `POST /api/mesh/devices` — register a simulated device.
- `GET /api/mesh/devices` — list simulated devices and peer links.
- `PATCH /api/mesh/devices/{deviceId}` — update availability.
- `PUT /api/mesh/devices/{deviceId}/peers/{peerId}` — connect two registered available peers.
- `DELETE /api/mesh/devices/{deviceId}/peers/{peerId}` — disconnect peers.
- `POST /api/mesh/packets/{packetId}/inject` — associate a persisted Phase 5 packet with a source device.
- `POST /api/mesh/gossip-rounds` — execute one deterministic round.
- `GET /api/mesh/state` — read simulated devices and packet transport state.
- `POST /api/mesh/bridges/{deviceId}/collect` — collect eligible encrypted packet references held by a bridge.
- `POST /api/demo/send` — validate and persist a signed encrypted payment, then inject its packet.
- `POST /api/mesh/flush` — submit bridge-held packets for deferred validation and settlement.
- `POST /api/mesh/reset` — restore the default simulated topology and active movement state.

The current application has no authentication middleware. These endpoints are development simulation controls and are mounted only when `NODE_ENV` is not `production`. Production requests to these paths receive the normal not-found response. This is a deployment boundary, not device authentication or bridge authentication; production mesh networking still requires an authenticated and authorized design.

## Error handling and concurrency

Invalid IDs, nonexistent devices, unavailable senders/targets, non-bridge collection attempts, absent persisted packets, expired instructions, invalid lifecycle transitions, and storage errors are explicit failures. Duplicate event application returns a no-op result. Per-process simulation rounds are serialized; MongoDB conditional updates remain the durable guard against duplicate packet events across concurrent route calls. Device registry mutations are synchronous in-process updates.

## Runtime limitations

The default mesh topology and device availability are process-local and reset
when the server restarts. Demo and bridge routes are not mounted in production.
This does not model real radios, production identity provisioning, UPI/NPCI, or
real-money transfers.

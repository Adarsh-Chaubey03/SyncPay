# SyncPay Phase 6: Software Mesh Networking

## Implementation plan

1. **Reuse:** Keep the existing Phase 5 encrypted envelope and hash, the shared `MeshPacketStatus` and `MESH_PACKET_TRANSITIONS`, persisted `MeshPacket` document, Express conventions, and React dashboard.
2. **Files to modify:** Shared mesh contracts; `MeshPacket` schema; server app and API; OpenAPI; client dashboard and styles; Phase 6 and architecture documentation; focused contract, service, route, and UI tests.
3. **New files:** A process-local simulated-device registry, a mesh simulation service with a Mongo-backed packet repository, mesh routes, their tests, Phase 6 execution result, and the mesh architecture document.
4. **Shared contract changes:** Add simulated device, peer, packet forwarding event, mesh state, and bridge collection DTOs. Keep existing shared transport status values.
5. **Database changes:** Add a bounded simulation subdocument to `MeshPacket` for source device, holders, forwarding events, and collected bridge IDs. No separate mesh collection or migration is planned; existing packet documents receive the optional fields when first injected.
6. **API changes:** Add REST device/peer management, packet injection, one-round gossip, mesh state, and bridge collection routes. The application has no authentication mechanism; document all simulation APIs as unauthenticated development controls.
7. **Tests:** Cover device/peer lifecycle, injection, deterministic multi-hop forwarding, duplicate and concurrent events, TTL and absolute expiry, bridge collection, route validation, and UI simulation state.
8. **Documentation:** Add this plan, the mesh architecture document, Phase 6 result, OpenAPI endpoints, propagation/lifecycle rules, runtime limitations, and Phase 7 handoff.
9. **Risks and boundaries:** Registry/topology is process-local and lost at restart; Mongo packet records are durable. No Socket.IO dependency exists, so use REST polling rather than adding a realtime protocol. Phase 6 consumes only an already-persisted Phase 5 packet, does not upload a client-local packet or create another decryption/ingestion path, and does not implement Phase 7 processing or settlement. Use conditional single-document writes for forwarding deduplication; do not claim multi-document transaction integration tests without a live MongoDB replica set.

## Design

See [Software Mesh Simulation](../../architecture/MESH_SIMULATION.md) for component boundaries, data ownership, atomic forwarding semantics, lifecycle, TTL, HTTP surface, errors, concurrency, and Phase 7 handoff.

The selected simulation topology is an in-memory, process-local graph. MongoDB remains the durable source of packet state and forwarding event records. REST is the command/query interface; the existing repository does not contain Socket.IO wiring or dependencies.

## Scope

Phase 6 implements software simulation only. It does not implement real radio networking, device authentication, complete bridge-to-backend ingestion, packet decryption in relays, payment settlement, account balance mutation, or financial success notifications.

## Status

Design documented; implementation and validation results will be recorded in `result.md` after execution. No feature should be marked complete until it is implemented and tested.

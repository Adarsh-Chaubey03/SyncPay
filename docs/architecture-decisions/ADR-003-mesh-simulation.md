# ADR-003: Use a Software Mesh Simulation

## Status

Accepted for Level 1.

## Context

The reference project demonstrates software mesh behavior without real Bluetooth. SyncPay must preserve this model and defer hardware communication.

## Decision

Represent devices and packets in memory and implement TTL-decrementing gossip rounds as the initial mesh.

## Rationale

- It makes propagation, relays, bridges, and duplicate behavior reproducible.
- It avoids BLE and mobile OS variability.
- It enables Jest, API, concurrency, and dashboard tests.

## Trade-offs

- It does not demonstrate real discovery, radio range, duty cycling, or transport reliability.
- It cannot model mobility and actual dropped packets accurately.
- Production real-device communication requires a separate persistent queue and transport adapter.

## Consequences

Level 1 is complete only as a software simulation. Real Bluetooth or Wi-Fi Direct is Level 2 and not part of this phase.

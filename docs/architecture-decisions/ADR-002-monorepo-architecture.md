# ADR-002: Use a TypeScript Monorepo

## Status

Accepted for Level 1.

## Context

Client and server share route data, packet models, device state, and API contracts. A monorepo can keep shared boundaries visible while allowing separate runtime packages.

## Decision

Structure the repository under `apps/client`, `apps/server`, and `packages/shared`, with documentation outside runtime applications.

## Rationale

- Shared domain types and contracts reduce drift.
- Documentation and implementation remain in one versioned repository.
- Independent client/server builds preserve deployment boundaries.
- A single CI workflow can build and test all packages.

## Trade-offs

- Build and dependency tooling adds setup complexity.
- Cross-package changes may require coordinated versioning.
- A monorepo can become too broad if package boundaries are not maintained.

## Consequences

The implementation must define package ownership and not import server internals from the client or bypass shared contracts.

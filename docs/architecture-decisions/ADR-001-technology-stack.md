# ADR-001: Select the MERN and TypeScript Technology Stack

## Status

Accepted for Level 1 software simulation.

## Context

The project requires a React dashboard, an HTTP and realtime backend, MongoDB persistence, Redis coordination, cryptography, and Web-oriented device simulation.

## Decision

Use React and TypeScript on the client, Node.js and Express.js with TypeScript on the server, MongoDB with Mongoose, Redis, Socket.IO, Node.js Crypto, Jest/Supertest, Docker Compose, and GitHub Actions.

## Rationale

- TypeScript provides shared types and compile-time checks across client and server.
- React supports a stateful monitoring dashboard.
- Express provides a small, explicit HTTP boundary.
- MongoDB matches document-oriented durable records and supports replica-set transactions.
- Redis supports distributed atomic duplicate claims.
- Socket.IO provides dashboard realtime updates.
- Node.js Crypto provides the required RSA, AES-GCM, Ed25519, SHA-256, and secure-random primitives.

## Trade-offs

- Node.js service concurrency differs from the reference JVM thread model.
- MongoDB transaction setup is more operationally involved than H2.
- Socket.IO is an additional realtime protocol with reconnect and ordering considerations.
- Express does not provide Spring-style conventions or dependency injection.

## Consequences

The implementation will use explicit TypeScript services and Docker-based local infrastructure.

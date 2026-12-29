# SyncPay Phase 2

## Phase Objective

Phase 2 establishes a reproducible TypeScript MERN monorepo foundation. It creates no payment, cryptography, mesh, database business, or dashboard functionality.

## Workspace and Tooling

The repository uses pnpm 10 workspaces with `apps/client`, `apps/server`, and `packages/shared`. Root scripts run lint, formatting, type-checking, tests, and builds across the workspace. Strict TypeScript configuration is inherited from `tsconfig.base.json`.

Node.js 22 is recorded in `.nvmrc`, matching the available Node.js LTS environment.

## Frontend Foundation

The Vite React application uses TypeScript and Tailwind CSS. A minimal placeholder is shown only to verify the build and shared-package import. shadcn/ui is prepared through `components.json`; no SyncPay business dashboard is implemented.

Vitest and Testing Library provide a frontend smoke test.

## Backend Foundation

The Express application separates environment loading, app initialization, middleware, route registration, and HTTP startup. Only `GET /health` is implemented.

Zod validates backend startup environment values. Backend-only values are not exposed through Vite.

## Shared Package

`@syncpay/shared` is independently buildable and exported through `dist`. The frontend and backend import a package-level placeholder only. No Phase 3 domain contracts are defined.

## Code Quality

ESLint, Prettier, EditorConfig, strict TypeScript, and root scripts are configured. Formatting is scoped to maintained source and documentation areas.

## Infrastructure

Docker Compose defines MongoDB and Redis. MongoDB uses image `mongo:8.0`, a persistent volume, a health check, and a single-node `rs0` replica set initialized by a separate initialization service. Redis uses image `redis:7-alpine`, append-only persistence, a health check, and a persistent volume.

Docker Engine was not available in the execution environment, so Compose startup and replica-set status could not be executed locally.

## Testing

Jest 29 and Supertest verify `GET /health`. Vitest and Testing Library verify a frontend heading. Tests pass locally.

## CI

GitHub Actions validates lockfile installation, lint, type-check, tests, and production build on pushes and pull requests. It is configured but was not executed as a hosted workflow.

## Validation

- pnpm install and lockfile generation succeeded.
- ESLint passed.
- Strict workspace type-check passed.
- Shared, client, and server builds passed.
- Frontend and backend smoke tests passed.
- Scoped Prettier check passed.
- Docker Engine was unavailable, preventing Compose startup verification.

## Limitations

No Mongoose business models, payment routes, cryptography, mesh, Redis idempotency, real-time business events, or dashboard views were implemented. OpenAPI contracts remain deferred.

## Phase 3 Prerequisites

Before Phase 3, a Docker-capable environment should verify MongoDB `rs0` initialization and Redis connectivity. Phase 3 may then define shared contracts, API specifications, and domain design without changing the approved foundation.

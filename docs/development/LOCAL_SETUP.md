# Local Setup

## Prerequisites

- Node.js 22 from `.nvmrc`
- pnpm 10.20.0
- Docker with Docker Compose

## Install

```powershell
corepack enable
corepack prepare pnpm@10.20.0 --activate
pnpm install --frozen-lockfile
```

If `pnpm` cannot be activated globally on Windows, use `npm exec --yes pnpm@10.20.0 -- install --frozen-lockfile`.

## Start infrastructure

Copy `.env.example` to `.env` for shell-based configuration. Start MongoDB and Redis:

```powershell
docker compose up -d
docker compose ps
```

MongoDB is configured as a single-node replica set named `rs0`. Development connection:

```text
mongodb://localhost:27017/syncpay?replicaSet=rs0&directConnection=true
```

Redis connection:

```text
redis://localhost:6379
```

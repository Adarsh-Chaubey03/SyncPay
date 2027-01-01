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

## Run the application and demo

The server defaults to the local MongoDB and Redis URLs above and generates a
temporary RSA key in development. From the repository root, start the client
and server:

```powershell
corepack pnpm dev
```

Open the Vite URL printed by the client. The server initializes the four demo
accounts at startup; it only sets their initial balances when creating them.
In the dashboard:

1. Prepare the selected sender device.
2. Select a recipient, enter an amount in minor currency units, review, and
   create the offline packet.
3. Send the encrypted packet to the mesh and run gossip rounds until its holder
   is `phone-bridge`.
4. Flush bridges. The bridge validates the signed instruction and MongoDB
   settles the transfer atomically. Refresh the ledger to see the result.
5. Reset the simulation to restore the default topology. Account balances and
   transaction history are preserved.

Demo account IDs are `account-alice`, `account-bob`, `account-carol`, and
`account-dave`. Amounts are INR paise (for example, `10000` is ₹100). The
development bridge token is a local demo credential, not an authentication
secret; the demo/dashboard routes are not mounted in production.

## MongoDB integration tests

The server integration suite clears data in its configured database. Use a
dedicated disposable replica-set database, never a development or production
database:

```powershell
$env:SYNC_PAY_MONGO_INTEGRATION_URI = "mongodb://localhost:27017/syncpay_integration_test?replicaSet=rs0&directConnection=true"
corepack pnpm --filter @syncpay/server test:integration
Remove-Item Env:SYNC_PAY_MONGO_INTEGRATION_URI
```

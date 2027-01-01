# SyncPay

SyncPay is an offline-first, UPI-inspired peer-to-peer payment simulation.

## Development

Requirements:

- Node.js 22
- pnpm 10.20.0
- Docker with Docker Compose

Install and verify:

```powershell
npm exec --yes pnpm@10.20.0 -- install --frozen-lockfile
npm exec --yes pnpm@10.20.0 -- lint
npm exec --yes pnpm@10.20.0 -- typecheck
npm exec --yes pnpm@10.20.0 -- test
npm exec --yes pnpm@10.20.0 -- build
```

Start infrastructure:

```powershell
docker compose up -d
```

Start development applications:

```powershell
npm exec --yes pnpm@10.20.0 -- dev
```

See [LOCAL_SETUP.md](docs/development/LOCAL_SETUP.md) and [DEVELOPMENT_WORKFLOW.md](docs/development/DEVELOPMENT_WORKFLOW.md).

## End-to-end demo

The development server seeds Alice, Bob, Carol, and Dave demo accounts without
resetting existing balances. From the dashboard, prepare a sender device, create
an offline payment instruction, send its signed encrypted packet to the
simulated mesh, run gossip rounds until it reaches `phone-bridge`, then flush
the bridge to validate and settle it. The ledger and account balances update
from MongoDB. Resetting the simulation does not alter payment history.

The dashboard and bridge/demo routes are development-only. This is a local
simulation: it does not integrate with UPI/NPCI or transfer real money.

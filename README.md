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

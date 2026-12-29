# Development Workflow

Run all packages from the repository root.

```powershell
pnpm dev
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm format:check
```

The frontend runs with Vite on port 5173. The backend runs with Express on port 4000 by default.

Keep dependencies in workspace package manifests and regenerate `pnpm-lock.yaml` with pnpm. Commit lockfile changes with the affected source changes.

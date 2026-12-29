# Contributing

## Before changes

- Read the approved Phase 1 architecture and ADR documents.
- Keep Phase 2 changes focused on engineering infrastructure.
- Do not implement payment or security domain behavior unless explicitly authorized.

## Validation

Run:

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm format:check
```

## Commits

- Preserve unrelated user changes.
- Review `git status` before staging.
- Commit only relevant source and documentation.
- Do not commit secrets or reference repository files.

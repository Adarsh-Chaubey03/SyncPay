# Coding Standards

- TypeScript strict mode is required.
- Keep client, server, and shared package boundaries explicit.
- Use named exports for utilities and default exports only for React page components.
- Keep Express application initialization separate from HTTP server startup.
- Do not import server-only modules into the frontend.
- Add business types only after the Phase 3 domain contract is approved.
- Format source with Prettier and validate it with ESLint.
- Keep tests focused on observable behavior.

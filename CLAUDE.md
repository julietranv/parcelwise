# CLAUDE.md

## Project

**order-tracker**: a backend that tracks a shopper's online orders, deliveries and return windows, and reminds them before a return deadline passes. Order and shipping confirmation emails are forwarded in, packages are tracked through carrier APIs, and return deadlines are computed from each retailer's return policy.

This is a portfolio project for software engineering job applications. It is meant to show these skills, which appear often in job listings: **Node.js, TypeScript, REST APIs, AWS (Lambda, ECS, SES, SQS, S3, EventBridge, CDK) and PostgreSQL**.

The full design (architecture, database schema, API endpoints, hard problems, build plan) is in [`docs/design.md`](docs/design.md). Read it before planning any new feature, and follow it unless the user decides to change it.

## How to work with me

I'm learning this stack as I build, and I will need to explain every part of this project in job interviews. So:

- **Go step by step.** Give one small step at a time and wait for me to confirm before moving on. Don't make large multi-file changes in one go.
- **Explain in plain language.** Before or after each change, say what it does and why, as if I'm new to this. Define new terms the first time they come up. Analogies help.
- **Teach, don't just do.** For important logic (for example, the return-deadline calculator), let me try writing it first, then review my attempt and suggest improvements.
- **Tell me the commands to run** and what output to expect, so I learn the tools. Explain any warnings that appear.
- **Remind me to commit** with a clear message after each working step.
- When there's a real choice between approaches, briefly explain the tradeoff in a way I could repeat in an interview.

## Current state (as of Nov 30, 2026)

Done:
- Node v26 installed (via the nodejs.org installer, on a Mac).
- Project created with `npm init`; `"type": "module"` (ES modules) set in `package.json`.
- TypeScript 7, tsx and @types/node installed as dev dependencies.
- `tsconfig.json`: strict mode, `module`/`moduleResolution` NodeNext, `rootDir: src`, `outDir: dist`.
- Fastify 5 installed.
- `src/app.ts` exports `buildApp()`, with two routes: `GET /health` and `GET /hello`.
- `src/server.ts` starts the server on port 3000 (or `PORT`).
- `.gitignore` covers `node_modules`, `dist` and `.env`.
- One commit, pushed to GitHub as a public repo named `order-tracker`.

The server currently runs with `npx tsx src/server.ts`. There are no npm scripts yet.

## Next steps (milestone 1: core API, local only)

1. Add npm scripts: `dev` (`tsx watch src/server.ts`), `build`, `start`, `typecheck`.
2. Add ESLint (with typescript-eslint) and Prettier.
3. Add Vitest; first test checks `GET /health` using Fastify's `app.inject()`.
4. Run PostgreSQL in Docker with `docker-compose.yml` (Docker Desktop still needs installing).
5. Add migrations for the core tables: `users`, `retailers`, `return_policies`, `orders`, `order_items`, `return_windows`. Pick Drizzle or Prisma with me, explaining the tradeoff.
6. Write the return-deadline calculator as a pure function, test-first. Cover: clock starting at order vs. delivery date, end of day in the user's time zone, daylight-saving edges, holiday extensions.
7. Endpoints: `POST /v1/orders`, `GET /v1/orders`, `GET /v1/orders/:id`, `GET /v1/returns?due_within=7d`. Creating an order also creates its return window in the same transaction.
8. Integration tests against a real Postgres (Testcontainers), including a duplicate-order test.
9. GitHub Actions CI: lint, typecheck and tests on every push.

## Conventions

- TypeScript strict mode; no `any` unless explained.
- Relative imports use the `.js` extension (NodeNext ES modules), e.g. `import { buildApp } from './app.js'`.
- `app.ts` builds the app; `server.ts` only starts it. Tests use `buildApp()` and `app.inject()`, never a real port.
- Money in integer cents; timestamps as `timestamptz`; deadlines at end of day in the user's time zone.
- Never commit secrets or real emails. Secrets go in `.env` (gitignored); test emails must be redacted.
- Small commits with clear, present-tense messages.

# Chenetha by Koushikii

A handloom storefront and merchant workroom backed by Shopify.

## Instructions and context

- Read `AGENTS.md` before coding.
- Read the relevant sections of `docs/PROJECT_CONTEXT.md` and check
  `docs/IMPLEMENTATION_STATUS.md` before changing existing behavior.
- Inspect the current code and task board; historical rollout notes may be
  stale.
- Preserve Shopify as the commerce source of truth and keep production data and
  provider actions protected.

## Run & Operate

- `pnpm --filter @workspace/chenetha-storefront run dev` — storefront preview
- `pnpm --filter @workspace/api-server run dev` — API service
- `pnpm run typecheck` — typecheck workspace packages
- `pnpm run build:railway` — build the combined Railway application
- `pnpm --filter @workspace/api-server run test:returns` — returns integration tests
  using the isolated development database only
- Production serves `https://koushikii.com`; verify Railway status and
  `/api/readyz` after deployment.

## Stack

- pnpm workspaces, Node.js 24, TypeScript
- Storefront: React, Vite, Wouter, Clerk
- API: Express 5, Clerk, Zod
- Data: PostgreSQL, Drizzle ORM, Shopify, Cashfree, Shiprocket, Cloudflare R2
- OpenAPI source and generated clients: `lib/api-spec`, `lib/api-zod`,
  `lib/api-client-react`

## Where things live

- `artifacts/chenetha-storefront/` — public pages and merchant UI
- `artifacts/api-server/` — API, integrations, authorization, webhooks
- `lib/db/` — schema and migrations
- `docs/PROJECT_CONTEXT.md` — detailed project and business context
- `docs/IMPLEMENTATION_STATUS.md` — current verified status and blockers
- `.agents/memory/` — durable decision notes; consult relevant topic files

## Pointers

- Run `pnpm run typecheck` and the focused tests before reporting completion.
- Do not run real payments, refunds, shipment booking, AWB assignment, or
  production migrations without explicit authorization.
- See `AGENTS.md` for required business rules and development safeguards.

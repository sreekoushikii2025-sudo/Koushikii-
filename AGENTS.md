# Chenetha by Koushikii — agent guide

Chenetha is a single-merchant handloom storefront and workroom. Read this guide,
then the relevant sections of `docs/PROJECT_CONTEXT.md` and
`docs/IMPLEMENTATION_STATUS.md` before changing the application.

## Project map

- `artifacts/chenetha-storefront/` — React 19, TypeScript, Vite storefront and
  merchant UI.
- `artifacts/api-server/` — Express 5 API, provider integrations, authorization,
  and webhooks.
- `lib/db/` — PostgreSQL/Drizzle schema and SQL migrations.
- `lib/api-spec/`, `lib/api-zod/`, `lib/api-client-react/` — OpenAPI source and
  generated validation/client packages.
- `docs/PROJECT_CONTEXT.md` — business rules, architecture, integrations, and
  important decisions.
- `docs/IMPLEMENTATION_STATUS.md` — dated implementation and release status.

## Non-negotiable business and safety rules

- Shopify is authoritative for the connected store's products, variants,
  inventory, discounts, and commerce records. Do not create a competing local
  catalog or deduct inventory twice.
- Preserve existing product classifications and Shopify data. Dynamic category
  hierarchy is managed by the app; Shopify collection membership is a separate
  product-grouping feature.
- Guest browsing and a guest bag remain available. Require the existing Clerk
  shopper session for checkout and private shopper data; authorize merchant
  mutations on the server.
- Treat Cashfree's server-verified payment state as authoritative. A browser
  redirect or closed payment modal is not proof of payment. Do not collect card
  details or create an order from client-return data alone.
- Do not trigger a real charge, refund, shipment booking, AWB assignment, pickup,
  or production data change unless the user explicitly authorizes that action.
  Keep sandbox and live-action gates intact.
- Shiprocket quotes do not prove carrier acceptance. Keep ambiguous or
  ineligible bookings on hold; preserve existing references and never retry an
  uncertain creation just to obtain a different result.
- Returns are limited to damage in transit and defects on arrival. Do not
  introduce general returns or exchanges, automatic restocking, or unverified
  shipment/refund success.
- Never infer that an upload works from a signed URL alone. For R2 browser
  uploads, preserve private-bucket access rules and verify the exact production
  origin's CORS preflight.
- Keep secrets and customer personal information out of source, logs, tests,
  screenshots, documentation, and chat. Document variable names only.
- Do not copy data between Replit/Neon development and production without an
  explicit, reviewed migration plan. Do not apply development migrations to
  production without approval.

## Implementation rules

- Inspect the current implementation before relying on old task notes or
  historical rollout documents. Mark unverified assumptions as unknown.
- Extend the existing API, schema, components, and generated contracts; do not
  create duplicate integrations or sources of truth.
- Keep customer-facing copy focused on shoppers, not internal providers or
  infrastructure. Preserve the approved Chenetha aesthetic: warm cream, brand
  red `#B22222`, South Indian handloom references, and readable Telugu/Hindi.
- Do not invent customer quotes, maker identities, product claims, or customs
  classifications.
- Keep layouts responsive and preserve accessible labels, keyboard use, and
  clear loading/error states.
- Update `docs/PROJECT_CONTEXT.md` when durable architecture or business
  decisions change. Update `docs/IMPLEMENTATION_STATUS.md` when implementation
  or release status materially changes.

## Run and verify

- `pnpm --filter @workspace/api-server run dev` — run the API service.
- `pnpm --filter @workspace/chenetha-storefront run dev` — run the storefront.
- `pnpm run typecheck` — typecheck workspace packages.
- `pnpm run build:railway` — production build for the combined Railway service.
- `pnpm --filter @workspace/chenetha-storefront run test:catalog-taxonomy`
  and `test:mega-menu-navigation` — taxonomy/navigation checks.
- `pnpm --filter @workspace/api-server run test:returns` — returns tests; uses
  the isolated development Neon connection and cleans up its test records.
- Check artifact workflows in Replit before using the preview. After a release,
  verify the exact Railway deployment and smoke-test `https://koushikii.com/`
  plus `/api/readyz`; a Git push alone is not deployment proof.

## Before finishing a task

1. Check the current project task board to avoid duplicate or stale work.
2. Test the behavior changed, then run typecheck/build checks appropriate to it.
3. Check `git diff --check` and inspect the final diff for unintended files.
4. Report what was verified separately from what remains unverified.

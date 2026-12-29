# Implementation status

**Snapshot date:** 2026-12-29
**Scope:** Repository state plus the currently available conversation and
project memory. This file does not claim that every provider flow was exercised
in production.

## Completed and verified

- **Meta browser events (2026-12-29):** after consent, the store sends one
  PageView per page (not on admin pages) and sends InitiateCheckout even when
  consent is given after checkout opens. Events Manager receipt of AddToCart,
  InitiateCheckout and Purchase from `koushikii.com` is still unconfirmed.
- **Meta domain verification tag:** the provided verification tag is included in
  the storefront's static homepage `<head>`. After deployment, the site owner
  still needs to click **Verify domain** in Meta Business Manager.
- **Product fabric composition and Region placement (2026-12-29):** the product
  summary displays the saved fabric composition instead of Region, and the
  Region value appears under **View product details**. Both use existing
  Shopify product data; blank optional values stay hidden. The focused product
  browser test, workspace typecheck, and Railway build passed. Railway deployed
  commit `e21093fbbceace62de82b129cc9766ca6459fe87`; `/` and `/api/readyz`
  returned HTTP 200, the live product bundle contains the new label, and the
  public catalog returned 195 products with composition values. No production
  product, order, or database data was changed.
- **Product label and privacy choice copy (2026-12-29):** the product's fabric
  value is labeled **Product** (with Telugu and Hindi translations), and the
  consent panel uses the approved “Help us reach more saree lovers” heading,
  message, and **Allow** / **No, thanks** actions. Focused browser tests,
  workspace typecheck, and the Railway build passed. Railway deployed commit
  `b5cca39c37190732e8c37b99d495b2b856b61337`; the service is online, `/`,
  `/Checkout`, and `/api/readyz` return HTTP 200, and the live bundles contain
  the updated copy and label. No production product, order, or database data
  was changed.
- **Railway storefront/API deployment:** custom domain
  `https://koushikii.com` serves the combined app. On 2026-12-08 the active
  deployment from commit `48af98a8b3f2a8f8ec0ec26a447114a511d66647` completed
  successfully. The homepage, `/api/readyz`, and `/api/categories` returned
  HTTP 200; Railway reported the service online with no active issues.
- **Category navigation and thumbnail updates:** the production build includes
  the dynamic Collections mega menu, balanced Cotton subcategory columns,
  collapsed Regional Handlooms subcategories, category thumbnail upload
  support, thumbnail removal from a category (without deleting the stored
  file), and category media visibility checks. Live `/api/categories` returned
  34 categories after deployment. Browser, API, taxonomy, and navigation tests
  passed before release.
- **Nested Collections navigation:** direct categories and expanded descendant
  levels are live on Railway. The production API returned the expected 34
  categories and child counts; the Cotton, Mercerized cotton, Handloom Cotton,
  and Narayanpet paths passed live browser checks. Deployed on 2026-12-08 from
  commit `4e8b045fbe2661cce2c621cab15844a5e566d2b6`; no production category data
  was changed.
- **Product-specific specifications:** the product details drawer now displays
  saved border details and design/pattern values from the existing Shopify
  product-details metafield. Blank optional values remain hidden; the focused
  browser test and storefront typecheck pass.
- **Saree Care image management:** Admin upload controls and the public Care
  Guide rendering are implemented using the existing protected site-media
  flow. The `care_image` enum migration is applied and verified on both the
  development database (`NEON_DEV_DATABASE_URL`) and production Neon
  (`Koushikii` / `production`).
- **Category-management implementation:** admin category APIs, database
  hierarchy, archive safety, product classification mapping, and storefront
  consumers are present in the repository. The archived-category browser test
  verifies that an unused category leaves shopper navigation without removing
  other categories.
- **Build checks for the deployed category change:** workspace typechecks and
  `pnpm run build:railway` passed. A non-blocking Vite sourcemap warning
  appeared during the build; production health checks succeeded.

## Implemented, but production verification is incomplete

- **Damage/defect returns:** shopper request/timeline UI, merchant queue and
  checklist, return shipment and Cashfree refund workflows, database schema,
  and API tests exist. Policy is limited to damage in transit and defects on
  arrival. The available release notes say return migrations were applied to
  development, not production; verify production schema before deployment.
- **Checkout and payments:** Shopify cart, Shiprocket quotes, Cashfree payment
  session, server verification, and webhook reconciliation are implemented.
  Current checkout supports INR only. Sandbox behavior does not prove live
  payment readiness. After the server verifies a failed/closed payment, shoppers
  can return to checkout for a fresh quote and another attempt; pending payments
  remain status-check-only. Focused return-flow browser tests and workspace
  typecheck and Railway build pass. Deployed to Railway production on
  2026-12-29 from commit `97c92956450489e539a4f5dc067f6b30c2cfb06a`.
  Production `/`, `/Checkout`, and `/api/readyz` returned HTTP 200; Railway
  reports the service online with no active issues. No live payment was
  initiated; failure recovery was verified with simulated Cashfree responses.
- **Media uploads:** R2 signing, private media access, and upload code exist.
  A live merchant upload was reported interrupted. The available history does
  not record a successful retry after the Cloudflare policy change.
- **Merchant Shopify access:** Clerk account resolution was reported, but a
  previous Shopify workspace load issue was not followed by a recorded
  successful live retest. Shopify Admin scopes are independent of Clerk auth.
- **Homepage Shop by Collection section:** keeps the “Shop by Collection”
  regional handloom cards on Home and removes only the boxed regional
  subcategory strip beneath them; regional subcategories remain in the header
  mega-menu and Collections experience. The focused browser test confirms the
  cards render without the subcategory strip.
- **Koushikii’s Edit category group:** deployed to Railway on 2026-12-12 from
  commit `e46542346fa432a5c4fa1bcb514f69aa542df213`. It is a managed category
  group with its own Shopify product field (`koushikiiEdit` /
  `chenetha.koushikii_edit`) in Category Management, the merchant product
  editor, the Collections mega-menu, and the Home page section. Sorting by
  price/date, category and fabric filters, price range, category search, product
  assignment, and navigation passed focused browser tests. Workspace typecheck,
  API category/product tests, taxonomy/navigation tests, and the Railway build
  passed. Railway reports the deployment successful; `https://koushikii.com/`,
  `/api/readyz`, and `/api/categories` returned HTTP 200. No Koushikii’s Edit
  root exists in production data yet, so create it and its subclasses in Admin
  before the storefront section has content. A follow-up browser test reproduced
  a blocked quick-add root form because its required slug was blank; the form
  now pre-fills the name and slug, and this correction is included in the
  2026-12-17 Railway release. The development Neon branch contains the root plus
  three example subclasses (Festive Edit, Everyday Edit, and Classic Drapes);
  no production Koushikii’s Edit categories or Shopify product assignments were
  changed.
- **Merchant-entered product identifiers:** new products now require a trimmed
  1–255 character custom ID, stored separately from Shopify’s native product ID
  and SKU in a private, unique `chenetha.custom_product_id` metafield. Editing
  products can change the ID; legacy products without one remain editable
  without a backfill. Shopify Admin API 2026-04 supports the unique-value
  capability used for enforcement. API product tests, focused browser tests,
  workspace typecheck, and the Railway build passed. The production Neon
  migration added the return-claims tables and nullable custom-ID snapshot
  column; Railway deployed commit
  `ec8d47443f06d170d20d92df68fbcd6964e0171f` on 2026-12-15. The homepage,
  `/api/readyz`, and `/api/categories` returned HTTP 200, and Railway reported
  the service online. No Shopify products or orders were created or modified.
  The preview `test:returns` run had one claim-creation failure (HTTP 502);
  it was not rerun after the production migration.
- **Storefront custom-ID search:** collection search now checks the exact
  merchant-only ID server-side, returns only IDs for already-published products,
  and never includes the private ID value in the public response. The live
  Railway release is online; `/` and `/api/readyz` passed, and the production
  search returned the published product after the approved custom-ID update.
  No other Shopify product data was changed. Focused API/browser tests,
  workspace typecheck, and Railway build passed.
- **New Arrivals “View all pieces”:** the homepage link now opens Collections
  with a new-arrivals-only filter, using the new-arrival tag or Shopify’s New
  Arrivals collection instead of the full catalog. Included in the
  2026-12-17 Railway release; no Shopify data was changed.
- **Our Story video management:** the caption no longer identifies the clip as
  client-supplied. The video has a dedicated Storefront content record and can
  be replaced from Admin; its source path is shown to the merchant, and the
  story clip is kept out of the separate Videos feed. After approval, production
  Neon received the additive placement enum, unique index, and one published
  video record. Railway deployed commit
  `82f37a649048f6d1f3a4cbb74d0328dbc675300e` on 2026-12-17. The live
  `/api/site-content` returns the record, the MP4 serves successfully, and `/`,
  `/api/readyz`, and `/api/site-content` returned HTTP 200. Workspace typecheck,
  Railway build, focused Admin upload and video-feed tests, Our Story
  English/Telugu/Hindi tests, and category taxonomy/navigation/archive browser
  tests passed.
- **Merchant website orders view:** Admin has a protected, paginated list of
  paid checkouts originating on the website, joined with Shopify customer,
  address, item, payment/fulfilment, and saved Shiprocket tracking details.
  Pending Shopify syncs remain visible from saved checkout details. Merchants
  can search across order history by customer, order, or AWB and manually
  refresh tracking for an active booked shipment with an assigned AWB. Refresh
  uses Shiprocket's read-only tracking lookup and saves returned status/events;
  a quote without an AWB is not eligible. Tracking links are HTTPS-only.
  Current source additionally retries Shopify order tracking metadata sync and
  updates fulfillment tracking. It creates a Shopify fulfillment only after a
  pickup-or-later carrier status, not when an AWB is first assigned. The
  current migration and Shopify permission requirements are documented in
  `docs/SHIPROCKET_COURIER_AWB_INTEGRITY.md`; production app permissions and
  live fulfillment behavior remain unverified. Focused order, tracking,
  authorization, and pagination tests, workspace typecheck, and Railway build
  passed. Railway deployed commit
  `be0466e33c32a14d52417aa3f84abc528224da66` on 2026-12-17; `/`,
  `/api/readyz`, and `/admin/orders` returned HTTP 200, while the unauthenticated
  orders API correctly returned HTTP 401. The authenticated order list was not
  visually checked because the preview browser is not signed in. No production
  order or shipment data was changed.
- **Shipment lifecycle:** quote, booking controls, tracking callback, and
  return-shipment code exist. Real carrier acceptance is not established by a
  quote or sandbox test.

## In progress

No active implementation item can be confirmed from the repository snapshot
alone. The live Replit task board is the authority for mutable task status;
check it before treating proposed items as started or completed.

## Pending

- Re-test an image upload from the live merchant page and verify R2 CORS for
  the exact production origin.
- Re-test merchant product/admin access with the intended account and verify
  the installed Shopify app's actual scopes.
- Obtain explicit approval and verify the correct production database before
  applying return-related migrations or enabling live refund/reverse-shipment
  flags.
- Verify international export documents, Shiprocket account readiness, and
  HSN/product classification per item before enabling international checkout.
- Review the current Replit project task board before choosing additional work;
  proposed tasks are mutable and are not duplicated here as a fixed backlog.

## Blocked or gated

- Live Cashfree checkout stays gated by `CHECKOUT_LIVE_ENABLED` and Cashfree
  production readiness. Do not assume the account's International Cards
  confirmation enables the app's non-INR path.
- Live outbound booking stays gated by `SHIPROCKET_LIVE_BOOKING_ENABLED`.
- Live return pickups and production refunds stay gated by
  `RETURN_LIVE_SHIPMENTS_ENABLED` and `RETURN_LIVE_REFUNDS_ENABLED`.
- International checkout is gated on the merchant's export setup and verified
  product classifications; HSN 5007 is for one representative saree only.

## Known issues and cautions

- **R2 upload:** signed upload URL does not prove the browser can `PUT` to R2.
  Check the correct Cloudflare account/bucket, production CORS origin, and
  preflight result.
- **Shopify merchant permissions:** released app scopes and the scopes granted
  to the installed app are separate. A restart cannot grant missing scopes.
- **Shiprocket warehouse mapping:** an available rate does not prove the
  carrier can assign an AWB. Investigate existing references first; never
  create a duplicate shipment to bypass an ambiguous result.
- **Return notifications:** shopper updates are in-app. Email/WhatsApp contact
  remains a manual merchant action; opening a contact link does not send or
  confirm delivery.
- **Historical rollout documents:** shipment and migration files are dated
  records, not live provider or order state. Check the current database and
  providers before any operational action.

## Verification commands

```sh
pnpm run typecheck
pnpm run build:railway
pnpm --filter @workspace/chenetha-storefront run test:catalog-taxonomy
pnpm --filter @workspace/chenetha-storefront run test:mega-menu-navigation
pnpm --filter @workspace/chenetha-storefront run test:catalog-category-archive-browser
pnpm --filter @workspace/api-server run test:returns
```

`test:returns` uses the isolated development Neon connection, fixture providers,
and uniquely labelled records. Never point it at production. After a Railway
push, verify the deployed commit/status and smoke-test the storefront and
`/api/readyz`; a successful Git push alone is not release verification.

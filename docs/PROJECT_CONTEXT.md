# Chenetha by Koushikii — project context

**Last checked:** 2026-12-09. This document combines repository inspection,
current project memory, the available conversation context, and the attached
requirements for dynamic categories and damage claims. It does not reconstruct
conversation history that is no longer available.

## 1. Project overview

Chenetha by Koushikii is a single-merchant online storefront for Indian
handloom products, initially focused on sarees. Shoppers browse and build a bag
on the branded site; the merchant uses a protected workroom to manage the
connected Shopify store and editorial storefront content.

Shopify remains the commerce source of truth. The app adds shopper experience,
custom checkout/payment coordination, shipping quotes/tracking, editorial
content, and return-claim operations around that store.

## 2. Technology stack

- pnpm workspace, Node.js 24, TypeScript.
- Storefront: React 19, Vite, Wouter, TanStack Query, Clerk React.
- API: Express 5, Clerk Express, Zod validation, Pino logging.
- Persistence: PostgreSQL with Drizzle ORM; external hosting uses Neon.
- API contracts: `lib/api-spec/openapi.yaml`; generated types/client packages
  live in `lib/api-zod` and `lib/api-client-react`.
- Media: private Cloudflare R2 for uploaded site content on the external host;
  Replit development may use its separate storage provider.
- Hosting: one Railway Node service serves the storefront build and `/api`;
  `railway.json` defines build, start, and readiness commands.

## 3. System architecture

`artifacts/chenetha-storefront` contains public pages and merchant components.
`artifacts/api-server` owns API routes, Clerk authorization, Shopify/Cashfree/
Shiprocket clients, media access checks, and webhook handling. Shared DB schema
and migrations are in `lib/db`.

API route groups include `shopify`, `shopifyAdmin`, `shopper`, `shopperOrders`,
`websiteOrders`, `siteContent`, `storefrontSettings`, `catalogCategories`,
`cashfreeCheckout`, `returns`, and `health`. The API mounts them below `/api`.

Important routes include:

- Health: `GET /api/healthz`, `GET /api/readyz`.
- Storefront: `GET /api/shopify/products`, `GET /api/categories`,
  `GET /api/site-content`, `GET /api/shopify/cart`,
  `POST/PATCH /api/shopify/cart`, and cart line/discount actions.
- Shopper: `GET/PUT /api/shopper/preferences/...`,
  `GET /api/shopify/orders`, order detail, and tracking routes.
- Checkout: `POST /api/shopify/checkout/quote`,
  `POST /api/shopify/checkout/shipping-option`,
  `POST /api/shopify/checkout/payment-session`, and
  `GET /api/shopify/checkout/payment-status`.
- Webhooks: `POST /api/cashfree/webhook` and
  `POST /api/events/delivery`.
- Merchant: `/api/shopify/admin/...`, `/api/site-content/admin`,
  `/api/storefront-settings`, `/api/shopify/admin/categories`, and
  `/api/shopify/admin/returns/...`. `GET /api/shopify/admin/orders` lists
  paid website checkouts with Shopify customer/order details and saved shipment
  tracking. These customer details are returned only after server-side merchant
  authorization.

## 4. Database structure

The app database stores operational/editorial data, not a replacement Shopify
catalog:

- `site_content_items`: hero, tile, Saree Care fabric images, video, and other
  editorial content, including publication/approval controls. The Our Story
  loom video is a dedicated `video_post` placement, editable from Storefront
  content; it stays separate from the shopper video feed.
- `storefront_discount_promotions`: presentation/marketing metadata tied to
  Shopify discount identifiers.
- `storefront_return_settings`: return-claim policy settings.
- `catalog_categories`: local hierarchical category metadata; `parent_id` is a
  self-reference, with indexes and uniqueness constraints for category slugs.
- `cashfree_checkout_orders` and `cashfree_checkout_shipment_packages`: checkout
  snapshots/statuses and separately tracked shipping packages.
- The merchant website-orders view joins those checkout/shipment records with
  Shopify order data. Checkout snapshots may be reduced after shipment booking,
  so Shopify supplies customer, address, and line-item details for synchronized
  orders; the checkout snapshot supplies details for paid orders still awaiting
  Shopify synchronization.
- Return workflow: `return_requests`, `return_request_items`,
  `return_evidence`, `return_checklist`, `return_inspections`,
  `return_shipments`, `return_refunds`, and `return_timeline`. These records
  retain snapshots and external references; the schema enforces request links,
  deduplication, and timeline/checklist identity.

Shopify owns the product, variant, inventory, collection, discount, and order
records. Guest preferences remain browser-local; signed-in shopper preference
requests are scoped to the verified Clerk user. Never accept a shopper identity
from the client.

Replit preview uses a separate Neon development connection/branch. Production
data lives on Railway's external database. Inspect the target and obtain
approval before any production migration or data operation.

## 5. Authentication

Clerk protects shopper and merchant flows. The storefront keeps public browsing
available; checkout and private profile/order data require a shopper session.
Merchant access is allowlisted and checked by the API, not only hidden in the
UI.

Railway uses an independent external Clerk application. Replit-managed accounts,
profile/address preferences, and wishlists were not exported; shoppers and
merchants should register on the external app. Do not imply that a Clerk account
is a Shopify customer account or that Shopify order history is automatically
linked to it.

Keep `APP_ORIGIN` aligned with the canonical sign-in domain and validate the
whole browser-to-API flow when changing it. A working public catalog does not
prove authenticated merchant requests work.

## 6. Product and inventory management

The merchant workroom manages products, variants, photos/media, inventory views,
and discounts by calling Shopify. Products and inventory are not copied into a
competing application database. Product availability and demo/placeholder
eligibility must be checked server-side before a purchase.

Preserve Shopify field definitions. Existing scalar classification metafields
must remain compatible; multi-value classifications use the established JSON
representation. Keep verified piece details separate from classifications and
hide blank shopper-facing details.

The merchant-entered `chenetha.custom_product_id` remains private in Shopify,
but its value is intentionally exposed in the public catalog for published
products and shown as “Product code” on product detail pages. Keep it separate
from Shopify's variant SKU and native IDs; products without a custom ID omit
that detail from the page.

Never change inventory with a second local deduction. Confirm the active Shopify
API version, installed app scopes, and returned inventory state before changing
Shopify mutations.

## 7. Category hierarchy

The `catalog_categories` tree supports managed parents and children, category
type/product field, name, slug, optional description/image, display order,
visibility, active state, legacy Shopify values, and archival. Category APIs
import/match Shopify classifications and expose public active/visible nodes.
The merchant UI manages the hierarchy; product forms use the shared category
data instead of hardcoded category names.

Fabric, Weave / Print, Regional Handlooms, and Koushikii’s Edit are distinct
product fields (`fabric`, `craftTechnique`, `regionalHandloom`, `koushikiiEdit`).
Shopify collection membership is a separate optional product grouping and must
not be mistaken for a fabric/tradition or Koushikii’s Edit assignment. Category
changes feed the home tiles, header, browse filters, and product navigation. Keep the homepage
“Shop by Collection” regional handloom cards, but omit the boxed regional
subcategory strip beneath them (regional subcategories stay in the mega-menu
and Collections page). Hiding preserves product assignments. A category cannot
be archived while it has children or assigned Shopify products; move or
reassign first.

The current mega-menu renders its category links in a single vertical sequence
sorted by saved display order (then name). The 2026-12-08 version was verified
in the browser and deployed to Railway. See the implementation status for the
specific test coverage and remaining limits.

## 8. Shopping cart and checkout

The bag is a Shopify Storefront cart. Guests may browse and manage a guest bag;
sign-in is required when checkout starts. Preserve the Shopify cart ID across
the auth return; do not silently merge guest data into a different account.

The current Chenetha checkout component uses a Cashfree hosted payment session
in a modal and asks the API for a Shiprocket quote. The API validates cart,
address, quote expiry, amount, currency, and shopper ownership. Use Shopify's
current order/discount allocations and keep payment, shipping, and shipment
statuses distinct. Do not rewrite Shopify checkout URLs in flows that use
Shopify-hosted checkout.

The current custom Cashfree/order-sync path accepts INR only. Do not enable
other currencies until settlement, price math, payment, and Shopify sync are
verified end to end.

After the server verifies Cashfree payment, it synchronizes the Shopify order.
Do not make order or payment decisions from a frontend return alone. Discounted
totals must account for Shopify cart/order-level allocations, not just unchanged
line prices.

## 9. Cashfree payments

Cashfree is integrated for checkout sessions, backend payment-status
verification, signed webhook reconciliation, and return refunds. The storefront
must keep the payment page/session alive while a shopper may complete a QR
payment on another device. The server's verified state—not the browser return—
controls Shopify order sync and later shipment eligibility.

Sandbox remains the default. Production checkout requires the explicit live
gate and verified merchant readiness. Do not store card details or expose
provider credentials/responses. For refunds, preserve original payment
references, idempotency, integer minor-unit balance checks, and reconciliation
holds for ambiguous outcomes.

The merchant confirmed International Cards and INR settlement, but the custom
checkout's order-sync path remains INR-only. The full Cashfree account currency
list and production activation are not established by that confirmation.

## 10. Shiprocket shipping

Shiprocket supplies live destination-based shipping quotes. The current checkout
selects the lowest serviceable rate; it does not present an unverified provider
recommendation. Changes to cart, address, or parcel invalidate the quote.
Variant weight must be valid; do not silently substitute a product weight.

Live outbound booking is separately gated. A quote or invoice does not prove
carrier acceptance. Preserve existing Shiprocket references on ambiguous
responses; do not create replacement orders, duplicate pickups, or remove
product eligibility flags to force acceptance.

International shipping remains conditional on the merchant's export setup and
verified classification for each product. HSN 5007 is confirmed only for one
representative saree; do not apply it across the catalog.

The delivery callback is provider-neutral at `/api/events/delivery` and
authenticates Shiprocket's configured token through `x-api-key`. Do not log the
token or raw callback body.

Paid checkout shipments retain the exact selected quote, serviceability inputs,
and parcel payload until the corresponding provider references are saved. Keep
the quoted courier separate from any provider-confirmed courier; a mismatch or
unavailable service requires merchant review without changing the shopper's
shipping charge or replacing provider references. AWB assignment alone is not a
pickup confirmation. Shopify tracking metadata is updated from saved tracking,
and a Shopify fulfillment is created only after pickup or later physical
movement is confirmed. See `docs/SHIPROCKET_COURIER_AWB_INTEGRITY.md` for the
verified flow, permission requirements, migration, and release checks.

## 11. Order management and tracking

Shopper order views and tracking use Shopify order references plus verified
payment and Shiprocket delivery records. Keep payment status separate from
shipment status. Delivery eligibility should use verified carrier delivery
dates where policy requires it, not Shopify's fulfilled label alone.

Cashfree payment/order synchronization and Shiprocket tracking callbacks are
idempotent/reconciled server-side. A failed or unclear provider result stays
pending or requires reconciliation; do not present it as success.

## 12. Returns and refunds

The enforced policy is **damage in transit and defects on arrival only**, not
general returns or exchanges. The evidence window is configurable (four days
by default). Shoppers submit continuous unboxing evidence manually through the
existing WhatsApp handoff; clicking the link does not confirm receipt.
The Customer Care FAQ asks shoppers to send the full, unedited video within
1 or 2 days of delivery; this wording does not change the backend's configured
claim eligibility window.

Shopper routes include `/Orders`, `/Orders/:orderRef`, and a private return
timeline. Merchant actions are in `/admin/returns`. Return APIs include
`GET /api/shopper/returns`,
`GET/POST /api/shopify/orders/:orderRef/returns`, and
`/api/shopify/admin/returns/...`.

Reverse shipments use Shiprocket's return-order flow and a separate AWB; never
reuse the outbound shipment or create another sale/inventory deduction.
Cashfree refunds require the original successful payment, unique refund ID,
idempotency, available balance, and provider read-back. Ambiguous results block
automatic retries. Inspection and warehouse receipt are merchant confirmations;
no automatic restock occurs.

Customer updates are in-app. There is no configured transactional email or
automated WhatsApp sender; merchants contact shoppers and record that contact.
Closing a return requires provider-confirmed refund success and recorded
customer contact.

Production schema migration and live provider actions must be checked
separately from preview verification. See `docs/return-claims.md` for the
provider contract and migration/test cautions.

## 13. Admin panel

The protected single-store workroom provides overview, product/variant/media
management, discounts, category management, editorial content (including
Saree Care fabric images), returns, and store settings. Saree Care images use
the existing protected site-media upload flow and appear publicly only when
published. Shopify remains the place for payment-provider configuration,
shipping setup, and broader store operations.

Merchant API authorization must remain server-side. A Clerk session alone does
not grant Shopify scopes; verify the active installed app's granted permissions
when merchant data fails.

## 14. Frontend design system

Use the supplied Chenetha branding: warm cream backgrounds, brand red
`#B22222`, elegant typography, and South Indian handloom references. The shared
Kanjeevaram-inspired motif and cream kolam linework on red dividers are
intentional. Do not redesign unrelated areas when fixing a focused issue.

English is the default; Telugu and Hindi are also required. Translate
customer-facing dynamic content such as product and category names where
translations exist. The home experience includes distinct new-arrival and
premium browsing, regional/fabric exploration, handloom-making content, and
customer voices only when approved.

Use only client-approved customer quotes and factual product/business claims.
Keep one shared floating WhatsApp order control; do not add repeated page
banners. Keep technical provider names out of shopper-facing copy.

## 15. Responsive design requirements

Public catalog, menu, cart, checkout, account, order, and return flows plus
merchant forms must work on mobile and desktop. Keep Telugu script legible and
controls reachable by keyboard/touch. Test the changed flow at the viewport
sizes it affects; desktop-only verification is not proof of mobile behavior.

## 16. Deployment and infrastructure

- The custom domain `https://koushikii.com` is connected to Railway. One Railway
  service serves the React build and API; Replit remains the development/preview
  environment.
- Railway uses `pnpm run build:railway`, `pnpm run start:railway`, and
  `/api/readyz`. `/api/healthz` is the liveness endpoint.
- Neon PostgreSQL and private Cloudflare R2 provide external persistence/media.
  R2 upload CORS must allow the exact current storefront origin and required
  methods/headers while keeping the bucket private.
- External Clerk is independent from Replit-managed Clerk. Never copy its
  secrets or old user records.
- Environment variable names are in `.env.example` and `docs/railway-migration.md`;
  actual values belong only in Railway/Replit secret storage.
- A push is not proof of deployment. Verify the Railway deployment commit,
  health, homepage, and relevant API/media/auth flow before saying production
  changed.
- Keep the Replit copy available unless the owner explicitly changes hosting
  scope. Never infer secret flag values from variable names alone.

## 17. Completed features

Code present and verified in the repository includes the public storefront,
Shopify catalog/cart, protected merchant workroom, product/discount/content
management, dynamic category hierarchy, shopper preferences, checkout/payment
coordination, delivery tracking, and damage/defect return workflow. Verification
is feature-specific; use `docs/IMPLEMENTATION_STATUS.md` rather than assuming
every live provider path was exercised.

As of 2026-12-08, the single-column category-menu correction had a passing
browser check, was built, deployed to Railway, and passed the Railway
`/api/readyz` health check.

## 18. Pending requirements

- Reconfirm production image upload from the live merchant page after any R2
  CORS/token changes; the available history records an interrupted upload but
  not a confirmed successful retry.
- Recheck merchant Shopify administration after Clerk sign-in is resolved;
  session validity and Shopify app scopes are separate.
- Before a return workflow release, verify the production Neon schema/migrations,
  run the intended test plan, and keep live refund/reverse-shipment switches off
  until provider permissions and owner approval are confirmed.
- Do not enable broader international checkout until export documents,
  Shiprocket setup, per-product HSN, and currency/payment/order-sync handling
  are verified.
- Check the live task board for other current requests. Do not treat old
  proposed-task titles as proof of either an open bug or completed feature.

## 19. Known bugs and troubleshooting

- R2 upload signing can work while browser `PUT` fails at CORS preflight. Check
  the exact bucket/account, live origin, `OPTIONS` response, allowed headers,
  and `PUT` before changing application upload logic.
- Public Shopify catalog access does not prove merchant Admin API scopes. Check
  the exact installed app version and granted scopes before restarting services.
- Clerk redirect/session failures can be caused by an origin mismatch; use the
  canonical production domain and verify the startup contract.
- A Shiprocket rate does not prove the pickup warehouse is mapped to the
  carrier. Preserve provider references and investigate read-only before any
  authorized retry.
- Railway deployment state is authoritative for production; Replit preview and
  local builds are not production verification.
- Old rollout docs contain point-in-time snapshots. Verify current order,
  provider, database, and deployment status before acting on them.

No other unresolved runtime bug can be confirmed from the available repository
and conversation context. Treat reported incidents without a recorded
successful retest as **unverified**, not resolved.

## 20. Important technical decisions

- Keep Shopify as the commerce source of truth and the local DB for workflow,
  category, and editorial metadata.
- Keep merchant and shopper authorization distinct; derive user identity from
  verified Clerk sessions.
- Verify Cashfree and Shiprocket state server-side and fail closed on ambiguous
  provider outcomes.
- Keep public media conditional on approved/published references while storing
  uploads in a private bucket.
- Keep Replit development and Railway production data/configuration separate;
  production migrations and provider side effects require explicit review.
- Preserve Shopify scalar metafields; store multiple classification values as
  JSON without changing Shopify definitions.
- Verify Shopify API contracts against the active version before changing
  inventory, checkout, discounts, or idempotency behavior.

## Evidence and recovery limits

The repository, current project memory, attached requirements, and conversation
context currently available were reviewed. Deleted or unavailable Agent history
cannot be reconstructed. Where the available sources do not establish a live
result—especially R2 upload retry, Shopify merchant-page access, production
return schema, and external live-action flags—the status is explicitly left
unverified.

Durable decision notes remain in `.agents/memory/`; useful starting points
include `storefront-scope.md`, `external-hosting.md`,
`shopify-api-version-contracts.md`, `shopify-classification-storage.md`,
`shopify-discount-totals.md`, `shopify-product-details.md`,
`cashfree-cross-device.md`, `shipment-booking-safety.md`,
`shiprocket-webhooks.md`, `return-claims-policy.md`,
`neon-preview-branch.md`, and `cloudflare-account-selection.md`.

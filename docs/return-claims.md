# Damage claims, reverse pickups and refunds

## Scope

Damage in transit and defects on arrival only. This is not a general returns or
exchanges policy. The existing store setting controls the evidence window
(four days by default). Eligibility uses verified carrier delivery dates, not
Shopify's “fulfilled” label. Shoppers send continuous unboxing evidence manually
to the existing support WhatsApp number; opening the link does not confirm receipt.
The Customer Care FAQ asks shoppers to send the full, unedited video within
1 or 2 days of delivery. This public copy does not change the backend's
configurable claim eligibility window.

## Screens and APIs

- `/Orders`: private returns/status-update feed.
- `/Orders/:orderRef`: item/quantity claim form, WhatsApp handoff and claim timeline.
- `/admin/returns`: merchant queue, review, persistent fulfilment checklist,
  carrier verification and refund controls.
- Shopper API: `GET /api/shopper/returns` and
  `GET/POST /api/shopify/orders/:orderRef/returns`.
- Merchant API: `/api/shopify/admin/returns`, with detail, evidence, decision,
  checklist, reverse-shipment and refund/refresh actions.
- Existing signed Cashfree webhook and authenticated Shiprocket delivery callback
  also reconcile return records. Return tracking never overwrites the outbound AWB.

Updates are shown in the shopper's private in-app timeline and feed. No automatic
transactional email or WhatsApp delivery service is configured. Merchants must
contact the shopper for each significant change, then record customer contact.
The contact link opens the merchant's own mail app; it does not send a message.

## Provider contracts and safety

Shiprocket uses its dedicated `POST /orders/create/return`, not outbound order
creation. Pickup and merchant destination addresses are reversed. The account must
have a complete, configured pickup warehouse and support reverse logistics.
AWB assignment passes `is_return: 1`; pickup uses `/courier/generate/pickup`.
Official references:

- https://www.postman.com/shiprocketdev/shiprocket-dev-s-public-workspace/request/4hsuoja/create-a-return-order
- https://www.postman.com/shiprocketdev/shiprocket-dev-s-public-workspace/request/rbouga2/generate-awb-for-return-shipment
- https://www.cashfree.com/docs/api-reference/payments/latest/refunds/create
- https://www.cashfree.com/docs/api-reference/payments/latest/refunds/get-refund

Unknown creation/assignment/pickup outcomes block automatic rebooking. The merchant
checks Shiprocket using the saved unique reference, completes any unresolved
provider steps there, then uses **Verify existing pickup**. That action only reads
provider data. A missing AWB, unconfirmed pickup, missing product weight, invalid
address, or unsupported fractional-rupee provider item value never becomes a
fabricated success. No extra Shopify sales order or inventory deduction is created.

Cashfree refunds use the original paid order and successful payment reference,
an immutable refund ID, a stable idempotency key, integer-paise balance accounting,
and an order-wide transaction lock. Pending and uncertain local refunds reserve
balance. Provider status, amount and currency are read back before success is
recorded. Late pending notifications cannot reverse verified success.
Partial refunds require a reason. Receipt and inspection are required unless an
authorized merchant records an explicit exception.

Ambiguous Cashfree attempts are not automatically POSTed again. Check Cashfree
using the saved refund ID and refresh status. If it is absent or remains unresolved,
reconcile with the provider before any further refund; the app deliberately
blocks a second initiation. Credentials and provider response bodies are private.

Live side effects are disabled until explicitly enabled:

- `RETURN_LIVE_SHIPMENTS_ENABLED=true` allows reverse-booking requests.
- `RETURN_LIVE_REFUNDS_ENABLED=true` allows production Cashfree refund requests.
- Existing Cashfree production readiness controls still apply.

Do not enable these flags just to test a screen. Confirm the client's account
permissions and costs first. Sandbox tests mock provider HTTP; they do not send
live pickups, refunds, emails or WhatsApp messages.

Warehouse receipt and inspection are merchant confirmations with notes and
timestamps. Provider stages are computed from verified records and cannot be
manually ticked successful. Closure requires Cashfree-confirmed success plus
recorded customer contact. Nothing automatically restocks a returned item.

## Database and release

New additive migration:
`lib/db/migrations/20261128_return_claims_shipments_refunds.sql`.
It creates eight related return tables and constraints without changing original
payment, order or inventory history.

Applied through the explicit **development** Neon connection only. During testing,
the existing additive shipment-lifecycle migration was also needed in development:
`20261109_checkout_shipment_lifecycle.sql`. Neither migration was applied to
production during implementation. Production is externally hosted on Railway/Neon;
Replit Publish does not migrate that external database. Obtain approval and verify
the target before applying the new schema there, then deploy the code and consider
enabling the live-action flags. Keep existing callback authentication configured.

## Verification

Run `pnpm --filter @workspace/api-server run test:returns`.
The integration test requires the explicit `NEON_DEV_DATABASE_URL`, uses real
development PostgreSQL transactions, replaces all providers/auth with isolated
fixtures, and deletes only its uniquely labelled test records afterwards.
It never falls back to a production database.

Also run the API and storefront typechecks, storefront build, and the existing
Cashfree, Shiprocket, checkout and shopper-order regression suites.

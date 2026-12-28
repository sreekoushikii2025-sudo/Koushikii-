# Meta tracking launch checklist

Meta tracking is consent-gated. The storefront does not load the Pixel or send
commerce events until a shopper allows optional marketing tracking. The API
only sends Conversions API events for an opted-in checkout after Cashfree has
verified payment and Shopify has recorded the order.

The Replit Facebook integration is optional. A merchant can complete the
account, domain, and Events Manager checks directly in Meta Business Manager;
do not send an access token in chat.

## Merchant setup

- [ ] Approve the privacy notice and consent language for Meta cookies, hashed
  contact details, limited order data, and server-side conversion measurement.
- [ ] Select the intended Meta dataset/Pixel in Events Manager.
- [ ] Confirm that the dataset is connected to the intended advertising account.
- [ ] Set `VITE_META_PIXEL_ID` in the storefront deployment to the selected Pixel ID.
- [ ] Set the same `META_PIXEL_ID` in the API deployment.
- [ ] Store `META_CONVERSIONS_API_ACCESS_TOKEN` in API deployment secrets only.
- [ ] Confirm that `META_GRAPH_API_VERSION` is supported by the connected Meta app.
- [ ] Verify `koushikii.com` in Meta Business Manager.
- [ ] Review Aggregated Event Measurement and prioritize Purchase if Meta requires it.
- [ ] Configure `META_TEST_EVENT_CODE` only while using Events Manager Test Events;
  remove it before production measurement.
- [ ] Apply the database migration that adds durable Meta Purchase delivery state.

## Test Events verification

Use a non-production/test checkout and accept optional marketing tracking before
performing these actions. Confirm the events in the intended dataset's Test
Events view:

- [ ] Add a product to the bag. Confirm one `AddToCart` event after Shopify
  accepts the change, with the Shopify product ID, requested quantity, currency,
  and value for that addition.
- [ ] Open checkout with a valid bag. Confirm one `InitiateCheckout` event with
  the current Shopify product IDs, quantities, currency, and cart value.
- [ ] Complete a test payment. Confirm `Purchase` only after the server reports
  verified Cashfree payment and a saved Shopify order.
- [ ] Confirm the Purchase value includes the amount actually charged and the
  correct currency; confirm product quantities and identifiers match the saved
  Shopify cart.
- [ ] Confirm the browser Pixel and Conversions API Purchase share the same
  `eventID` / `event_id` and Meta deduplicates them.
- [ ] Repeat a status poll and replay a signed test webhook. Confirm neither
  creates another logical Purchase.
- [ ] Reject optional marketing tracking and repeat a test checkout. Confirm no
  Pixel or Conversions API commerce event is sent.
- [ ] Inspect the received payload and confirm it contains no payment-session
  credential, card details, or delivery address.

## Production sign-off

Record the merchant's verified values and actual test results before launching
ad spend:

| Item | Verified value / result |
| --- | --- |
| Meta dataset / Pixel ID | Screenshot shows dataset `Chenetha_by_Koushikii`, ID `1224667156886536`. Matching `VITE_META_PIXEL_ID` and `META_PIXEL_ID` are configured in Replit development and deployed to Railway production. The live build contains the ID but not the expected event calls. |
| Conversions API access token | Added as a Replit Secret for preview testing; not configured in Railway production. Never share the token in chat. |
| Intended advertising account | Merchant reports ad account `1418747903001387` is connected to the dataset. |
| `koushikii.com` domain verification | Merchant reports it is verified in Meta Business Manager. The dataset's 2026-12-28 Websites list shows the Replit preview hostname and `gtnbsw-x3.myshopify.com`, but not `koushikii.com`; event source and domain verification are separate checks. |
| Purchase event prioritization | Not verified; confirm whether required |
| `META_TEST_EVENT_CODE` | Set in Replit development only. Do not set it on the live-only Railway deployment; it can divert production server events into Meta Test Events. |
| AddToCart in Events Manager | The overview showed 8 events (4 browser, 4 CAPI); the later 7-day parameter panel shows 10 events, Event ID coverage 100%, and Value coverage 100%. Event match quality was 0.0/10 and deduplication unavailable. Website sources show Replit preview and Shopify, not `koushikii.com`. |
| InitiateCheckout in Events Manager | The overview showed 4 events (2 browser, 2 CAPI); the later 7-day parameter panel shows 8 events, Event ID coverage 100%, and Value coverage 100%. Event match quality was 0.0/10 and deduplication unavailable. No live `koushikii.com` source is confirmed. |
| PageView / Purchase and deduplication | PageView shows 5 browser and 5 Conversions API events; Meta marks deduplication “Not meeting best practices.” No Purchase row is visible. Merchant says Cashfree is unavailable in the test environment, so Purchase was not triggered. |
| Safe test target | Railway has only the live `production` environment. Use the existing Replit development preview for tests: it is configured for Cashfree sandbox, keeps live checkout disabled, and enables Shopify preview mode. |

Merchant-reported status received on 2026-12-26: intended ad account
`1418747903001387` is connected, `koushikii.com` is verified, deployment
settings are not configured, the CAPI token is not stored in Railway, and only
the live Railway environment is available for testing. A Meta Test Events code
has been created but must not be applied to that live-only environment.

Meta screenshot reviewed on 2026-12-26:

- The selected dataset is `Chenetha_by_Koushikii`, with Dataset ID
  `1224667156886536`.
- The merchant reports the dataset is connected to ad account
  `1418747903001387` and `koushikii.com` is verified.
- The overview lists `Conversions API · Meta pixel` under Integrations.
- The Websites list shows `gtnbsw-x3.myshopify.com`, not `koushikii.com`.
- The overview chart shows activity, but not event names, values, or
  browser/server deduplication. Use Test Events and the domain settings to
  verify those items directly.

Meta overview screenshot reviewed on 2026-12-27:

- The selected date range is November 29 through December 26, 2026, so it
  excludes December 27 and cannot answer whether any events arrived today.
- The merchant clarified that `gtnbsw-x3.myshopify.com` is the connected
  Shopify store domain and `koushikii.com` is the public storefront. This
  overview lists only the Shopify domain; it does not establish the custom
  domain's verification status or show event names. Use Test Events for
  real-time receipt and Settings for domain verification.

Meta overview screenshot reviewed on 2026-12-28:

- The event table shows PageView 10, Add to cart 8, and Initiate checkout 4;
  each row says last received about one hour earlier.
- The expanded Websites list identifies exactly two domains: the Replit preview
  hostname with 30 events in 28 days and `gtnbsw-x3.myshopify.com` with 6.
  `koushikii.com` is not listed as an event source.
- Add to cart shows 4 browser and 4 Conversions API events; Initiate checkout
  shows 2 browser and 2 Conversions API events. Both have 0.0/10 event match
  quality and deduplication “Not available.”
- Later 7-day Event parameters panels show Add to cart volume 10 and Initiate
  checkout volume 8; both report Event ID coverage and Value coverage at 100%.
  These coverage percentages do not reveal the actual event amounts or prove
  that browser and server copies used matching IDs. The “Below 200 events”
  status is an optimization-volume threshold, not evidence of failed delivery.
- PageView shows 5 browser and 5 Conversions API events, 4.4/10 match quality,
  and deduplication “Not meeting best practices.”
- No Purchase event is shown. The screenshots do not include the event payload
  values or explain which integration sent each copy; do not treat deduplication
  as verified.

Replit preview safety check on 2026-12-27:

- The development environment sets `CASHFREE_ENVIRONMENT=sandbox` and
  `CHECKOUT_LIVE_ENABLED=false`.
- `SHOPIFY_DEV_STORE_PREVIEW=true` is set, and the development app defaults to
  Replit's `shopify-store` connector rather than the production direct-Shopify
  credentials.
- Use the development Meta variables and Replit preview for test events.
  Do not leave the Test Events code on Railway production.
- Matching Pixel IDs and the temporary Test Events code are set in the Replit
  development environment, and the CAPI token is stored as a Replit Secret.
  Railway production has the Pixel IDs only; its CAPI token and test code are
  not configured.
- The Meta Purchase tracking migration was applied to Replit development only;
  the four tracking columns were verified there. Railway production has not
  been migrated.
- The API now allows checkout on a non-production Shopify store only when
  `NODE_ENV=development`, `SHOPIFY_DEV_STORE_PREVIEW=true`,
  `CASHFREE_ENVIRONMENT=sandbox`, `CHECKOUT_LIVE_ENABLED=false`, the Replit
  Shopify connector is selected, and the Admin and Storefront domains match.
  Production checkout continues to require the configured live store.
- The API and storefront workflows restarted successfully; the preview
  storefront and API health endpoint both returned HTTP 200.
- In a fresh preview browser, marketing consent was accepted and a successful
  development-store cart update called `AddToCart` with value `900 INR`.
  The Pixel script and its configuration loaded, but no Meta event request was
  observed; this does not prove Meta received the event.
- The isolated agent browser was redirected to `/sign-in`; the merchant later
  used a signed-in shopper and successfully updated the preview cart. The
  checkout quote then failed with 503 at the live-store guard. Do not count
  this as a successful checkout or Purchase.
- The merchant reports that `AddToCart` and `InitiateCheckout` appeared in
  Replit Test Events. Exact values and a screenshot still need to be collected.
- The merchant reports that Cashfree is unavailable in the test environment,
  so no Purchase event was triggered; do not use a live payment merely to
  complete this test.

Local implementation verification on 2026-12-26:

- Passed the three storefront browser tests for `AddToCart`, `InitiateCheckout`,
  and `Purchase`. They checked consent gating, fixture product IDs, INR values
  (`1250` for AddToCart and InitiateCheckout; `1370` for Purchase), and the
  browser Purchase `eventID` matching the server-provided ID.
- Passed the three Meta Conversions API unit tests and the 96 checkout/API
  tests. The tests used mocked Meta responses; one verified Purchase is emitted
  after verified order recording and repeated callbacks do not send it again.
- Passed `pnpm run typecheck`.

Railway configuration check on 2026-12-28:

- The project has only the live `production` environment and one
  `chenetha-storefront` service.
- A read-only check confirmed the only production changes were
  `META_PIXEL_ID` and `VITE_META_PIXEL_ID`. The merchant approved limited
  testing and the production consent notice; Railway deployed the changes
  successfully.
- Production has no `META_TEST_EVENT_CODE` or
  `META_CONVERSIONS_API_ACCESS_TOKEN` variable configured; neither was added.
- Before staging, no `META_*` or `VITE_META_*` variable names were present at
  service or shared environment scope. Values were not read.
- The live storefront bundle contains the selected Pixel ID. A fresh check
  found no Pixel loader or `AddToCart`/`InitiateCheckout` event calls in its
  46 reachable JavaScript chunks. The Railway service is online, but its
  current build cannot yet be counted as sending these storefront events.
- Railway applies variable changes by redeploying the affected service unless
  the changes are staged. Do not set the temporary Test Events code on this
  production-only target.

Development checkout guard verification on 2026-12-27:

- Added a development-only path for the matching Replit Admin and Storefront
  Shopify stores when Cashfree is sandboxed and live checkout is disabled.
- Verified the API test suite (96 passing), API typecheck, and API health
  endpoint after restart. This does not yet prove the merchant's Shopify
  connector scopes or a successful new checkout quote.
- The merchant reports `AddToCart` and `InitiateCheckout` appeared in Replit
  Test Events, but exact values were not provided. Purchase was not tested
  because Cashfree is unavailable in the test environment.
- The storefront's focused browser checks for AddToCart, InitiateCheckout, and
  Purchase passed. The full checkout browser suite had five failures in
  unrelated return-copy, product-summary, category-menu, and delivery-choice
  cases; do not treat those as Meta event failures or as evidence of a real
  Meta receipt.

These checks verify that the Pixel ID is present in the live bundle, but they
do not verify ad-account connection, domain ownership, live Meta event receipt,
or Events Manager deduplication. Keep launch sign-off incomplete until the
event code reaches the live build and actual production events are confirmed.

Do not treat a successful local build or a browser return URL as proof that Meta
received a Purchase event. Verify the event in Events Manager before relying on
campaign reporting.

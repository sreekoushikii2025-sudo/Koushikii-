# Meta tracking launch checklist

Meta tracking is consent-gated. The storefront does not load the Pixel or send
commerce events until a shopper allows optional marketing tracking. The API
only sends Conversions API events for an opted-in checkout after Cashfree has
verified payment and Shopify has recorded the order.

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
| Meta dataset / Pixel ID | Not configured in this repository |
| Intended advertising account | Not verified |
| `koushikii.com` domain verification | Not verified |
| Purchase event prioritization | Not verified; confirm whether required |
| AddToCart test | Not run; requires the merchant's Meta account |
| InitiateCheckout test | Not run; requires the merchant's Meta account |
| Purchase and deduplication test | Not run; requires Meta Test Events and a test payment |

Do not treat a successful local build or a browser return URL as proof that Meta
received a Purchase event. Verify the event in Events Manager before relying on
campaign reporting.

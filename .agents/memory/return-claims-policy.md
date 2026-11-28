---
name: Return claims policy
description: Approved scope for the returns, reverse-shipment, and refund workflow.
---

Chenetha accepts damage or defect claims only, not general returns, exchanges, changed-mind claims, or automatic refunds. Preserve the existing configurable evidence window (four days by default) and continuous unboxing-video requirement.

**Why:** The attached implementation brief included broader return reasons, but the user explicitly chose “Damage claims only” when asked to resolve the conflict with the published policy.

**How to apply:** Keep shopper reasons limited to damage/defects. Evidence sent manually through WhatsApp must be reviewed and confirmed by a merchant; clicking a WhatsApp link never counts as evidence receipt. Approval authorizes review of a remedy, not an automatic pickup, refund, or restock. Production migration and activation of live refund/pickup actions need separate authorization.

## Verification at realistic queue sizes

Claims-list verification should include a full page against the development database, with shipping and refund providers isolated.

**Why:** Small fixtures passed while a full merchant queue timed out waiting for the shared database connection pool. Mock-only database tests did not reveal that operational constraint.

**How to apply:** Preserve realistic full-page database coverage when changing claim-list loading or pagination; do not compensate for query fan-out by raising production connection limits without assessing capacity.

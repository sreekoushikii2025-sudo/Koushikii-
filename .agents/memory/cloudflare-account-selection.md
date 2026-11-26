---
name: Cloudflare account selection
description: Cloudflare connections can point to different accounts with identically named R2 buckets.
---
Verify the owning account independently for each Cloudflare connection before diagnosing or changing R2 settings. Do not assume the API connector and MCP connection target the same account.

**Why:** During the client handover, both accounts had a bucket named `koushikii-media`. The older account had valid CORS while the client's newer bucket had no CORS configuration, making a check against the older bucket misleading.

**How to apply:** Discover each connection's account and bucket ownership, then use the client-owned account for live-site configuration. A passing CORS check on a same-named bucket in another account does not validate production.

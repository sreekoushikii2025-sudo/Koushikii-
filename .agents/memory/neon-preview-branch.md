---
name: Neon preview branch
description: The Neon branch used by the Replit preview and its separation from live main.
---

Replit's development API connects to the `cashfree-checkout-dev` Neon branch. Neon `main` is a separate default branch used for live data.

**Why:** The application connects through `NEON_DEV_DATABASE_URL` in development, and the Neon project confirmed a distinct `cashfree-checkout-dev` branch alongside default `main`.

The Neon MCP prepare/complete migration pair defaults to `main` and has no target-branch parameter. A completed prepared migration can therefore update live schema even when the app uses a preview branch.

**Why:** A preview-only migration was completed against the default branch because the helper did not accept a branch selector.

**How to apply:** For preview-only schema changes, test on a temporary branch forked from `cashfree-checkout-dev`, then use `runSqlTransaction` with that branch's explicit ID after user approval. Verify both preview and live branch schemas before reporting; never assume the prepared migration follows the app's database URL.

As observed on 2026-12-09, the connected Neon MCP project `Koushikii` exposed only its `production` branch; it did not show `cashfree-checkout-dev`.

**Why:** The app's `NEON_DEV_DATABASE_URL` is external, and the connected Neon integration can be scoped to a different project or branch than the preview connection.

**How to apply:** Before any preview migration, reconcile the Neon integration's branch list with the actual preview database. If the Neon integration exposes only production, verify separation by comparing `pg_control_system().system_identifier` between `NEON_DEV_DATABASE_URL` and the Neon production branch (without printing connection strings). Once distinct clusters are confirmed and the user has approved a development-only migration, apply the SQL migration directly via `NEON_DEV_DATABASE_URL` and verify production remains unchanged.

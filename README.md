# brew-commerce

One commerce app that runs every store Will owns. Admin at **store.brew.rip**; each store is served, paid for and confirmed on its own domain. Built from the *Commerce Platform Plan* doc, phases 1–4.

```
store.brew.rip ──────────┐
store.hotdogcompetition.com ─┼─ nginx-proxy (beachhead.brew.rip) ─ frontend (Vue + nginx) ─ backend (Express) ─ postgres
future store domain ─────┘                                                    │            ├─ Stripe (Checkout Elements, webhooks)
                                                                              │            └─ brew-bucket (images, nightly backups)
```

The backend works out the store from the `Host` header. Unknown host → 404. Admin and webhook routes → 404 on every host except `ADMIN_HOST`.

## Layout

```
beachhead.json            public_service: frontend, stateful: postgres
docker-compose.yml        fixed volumes store-postgres, store-media
backend/                  Node 20, Express, ESM (so brew-bucket's drop-in client works unmodified)
  src/db/migrations/      numbered .sql, applied on boot, tracked in schema_migrations
  src/routes/             admin/*, storefront, webhooks (raw body), media, context, health
  src/services/           checkout, orders, webhooks, inventory, shipping, catalog, media, backups, email, secrets, auth, jobs
  src/lib/brew-bucket.js  copied verbatim from brew-bucket/clients
frontend/                 one Vue 3 build; boots as admin or storefront from GET /api/context
```

## Deploy on Beachhead (beachhead.brew.rip)

1. Create the app from this repo. Domain: `store.brew.rip`.
2. Env vars. All of these can be set **global** (no Target Service) — every one is named in the backend service's `environment:` block, so `.env` substitution carries it into the container. Setting any of them targeted to `backend` also works and takes precedence; `DB_PASSWORD` and `ADMIN_HOST` must be global, because compose substitutes them.

   | Var | Value |
   |---|---|
   | `DB_PASSWORD` | strong password (global — required) |
   | `ADMIN_HOST` | `store.brew.rip` (global; optional, that's the default) |
   | `SECRETS_KEY` | 32 bytes — `openssl rand -base64 32`, or 64 hex chars from `openssl rand -hex 32`. See below |
   | `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` | test keys through Phase 3 |
   | `STRIPE_WEBHOOK_SECRET` | `whsec_…` from the endpoint in step 7 |
   | `STRIPE_AUTOMATIC_TAX` | `false` until the Illinois registration is in Stripe Tax |
   | `BREW_BUCKET_URL` / `BREW_BUCKET_KEY` | control plane URL + a key scoped to `commerce-media` and `backups` |

   Optional, with defaults: `BREW_BUCKET_MEDIA_BUCKET`, `BREW_BUCKET_BACKUP_BUCKET`, `BACKUP_HOUR`. `PORT`, `DB_*`, `MEDIA_DIR` and `TZ` are set in docker-compose.yml — don't add them in the dashboard.
4. Set `always_on_services: [backend]`, or keep the app out of auto-pause. The expiry sweep, reconciliation and backups run in-process.
5. Deploy. Open `https://store.brew.rip`: the first account you create becomes the owner. Registration is invite-only after that (Users page).
6. **SECRETS_KEY:** 32 bytes, as base64 or as 64 hex characters; the System page shows a generated one while it's unset. Save it in your password manager **first**, then set it on `backend` and redeploy. Without it, every stored store key (Resend) is unreadable.
7. In Stripe → Developers → Webhooks, point an endpoint at `https://store.brew.rip/api/webhooks/stripe` with: `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.refunded`, `charge.dispute.created`.
8. In Stripe → Settings → Emails, turn **off** successful-payment receipts. Order emails come from each store through Resend instead.
9. In brew-bucket, create a `commerce-media` bucket (kept forever) and mint a key scoped to `commerce-media` (read/write/delete) and `backups` (write).

### Adding a store

1. Admin → Stores → Add a store. It starts with Contiguous US / Alaska & Hawaii / Military zones and a "Shirts" profile as the store default.
2. Point the domain's DNS at the brew.rip host.
3. Beachhead → the app → Additional Endpoints → service `frontend`, port `80`, that domain. Beachhead issues the cert.
4. Admin → store Settings → Domains → add the hostname.
5. Fill in Contact, Email (Resend key + test send), Returns, Shipping rates. Tick **Open for orders** when ready. Until then the storefront shows as a preview and checkout is refused.

## How checkout works

1. Cart lives in `localStorage` per store.
2. `POST /api/store/checkout` checks prices and stock, then in **one transaction** creates a pending order and reserves stock (`UPDATE … WHERE stock_on_hand >= qty`). Sold out → 409, and nothing is left behind.
3. It creates a Checkout Session: `ui_mode: elements`, inline `price_data`, `permissions.update_shipping_details: server_only`, US only, 30-minute expiry, per-store `statement_descriptor_suffix`, API version pinned to `2026-03-25.dahlia`.
4. The page mounts Stripe's shipping-address and payment fields on the store's own domain. On "Continue", the backend maps state → zone, prices the cart, and writes the address + one Standard rate to the session. First item + each additional per profile, summed across profiles. No rate → "we don't ship there yet".
5. The `checkout.session.completed` webhook marks the order paid. Signature is checked on the raw body. Event id and handling commit in one transaction, so a replay is a no-op and a failure lets Stripe retry.
6. `expired` webhook, a per-minute sweep (asks Stripe before expiring), and leaving the checkout page all release stock. Hourly reconciliation backfills anything missed while down, plus unsent confirmation emails.
7. Paid after expiry (rare race): stock is re-taken and the order is flagged.

## Local dev

```bash
# Postgres 16 on :5432, then:
cd backend && npm install && DB_PASSWORD=… ADMIN_HOST=localhost MEDIA_DIR=./.media npm run dev
cd frontend && npm install && npm run dev
# http://localhost:5173 = admin. Add a store domain like shop.localhost and open http://shop.localhost:5173
# Webhooks: stripe listen --forward-to localhost:3001/api/webhooks/stripe  (send Host: localhost)
```

## Deliberately not built (labelled seams)

- **Refunds from admin**: `POST /api/admin/orders/:id/refund` returns 501 (Phase 5). Refund in the Stripe dashboard for now; `charge.refunded` syncs the order. Refunds don't restock automatically; adjust stock by hand if the item comes back.
- Expedited rates, weight tiers, international zones, carrier rates, label buying.
- Shopper accounts, discounts, gift cards, subscriptions, per-store staff roles, Shopify/Gearline sync.
- Multipart image uploads and a CDN. Images are served from the local `store-media` volume, with brew-bucket as the durable copy.
- Markdown rendering on `/policies` (shown as pre-wrapped text).
- A separate staging app. Test vs live is the `livemode` flag on each order; System → "Archive test orders" at launch.

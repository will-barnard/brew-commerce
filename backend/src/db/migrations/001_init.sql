-- brew-commerce initial schema.
-- Every business table carries store_id. Money is integer cents.
-- Applied on boot by src/db/migrate.js and tracked in schema_migrations.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── Admin auth ────────────────────────────────────────────────────────────
CREATE TABLE admin_users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Server-side sessions: the cookie holds a random token, the table holds its
-- hash, so a session can be revoked and a DB leak doesn't hand out cookies.
CREATE TABLE admin_sessions (
  token_hash    TEXT PRIMARY KEY,
  admin_user_id BIGINT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE admin_invites (
  token_hash  TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  invited_by  BIGINT REFERENCES admin_users(id) ON DELETE SET NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── Stores ────────────────────────────────────────────────────────────────
CREATE TABLE stores (
  id                          BIGSERIAL PRIMARY KEY,
  slug                        TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  name                        TEXT NOT NULL,
  currency                    TEXT NOT NULL DEFAULT 'usd' CHECK (currency ~ '^[a-z]{3}$'),
  descriptor_suffix           TEXT CHECK (descriptor_suffix IS NULL OR length(descriptor_suffix) <= 22),
  support_email               TEXT,
  from_name                   TEXT,
  from_email                  TEXT,
  ship_from_address           JSONB,
  default_shipping_profile_id BIGINT,           -- FK added below (circular)
  next_order_number           INTEGER NOT NULL DEFAULT 1001,
  active                      BOOLEAN NOT NULL DEFAULT false,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE store_domains (
  id         BIGSERIAL PRIMARY KEY,
  store_id   BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  hostname   TEXT NOT NULL UNIQUE CHECK (hostname = lower(hostname)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE store_policies (
  store_id                BIGINT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  return_window_days      INTEGER NOT NULL DEFAULT 30,
  item_condition          TEXT NOT NULL DEFAULT 'Unworn, unwashed, with tags',
  return_shipping_paid_by TEXT NOT NULL DEFAULT 'customer' CHECK (return_shipping_paid_by IN ('customer', 'store')),
  exchange_method         TEXT NOT NULL DEFAULT 'refund_reorder' CHECK (exchange_method IN ('refund_reorder')),
  final_sale_note         TEXT,
  extra_md                TEXT,
  shipping_policy_md      TEXT,
  privacy_policy_md       TEXT,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE store_secrets (
  store_id   BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,           -- 'resend_api_key', …
  ciphertext BYTEA NOT NULL,
  iv         BYTEA NOT NULL,
  auth_tag   BYTEA NOT NULL,
  last4      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, kind)
);

-- ── Shipping ──────────────────────────────────────────────────────────────
CREATE TABLE shipping_zones (
  id         BIGSERIAL PRIMARY KEY,
  store_id   BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  states     TEXT[] NOT NULL DEFAULT '{}',   -- one zone per state per store, enforced in services/shipping.js
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX shipping_zones_store ON shipping_zones(store_id);

CREATE TABLE shipping_profiles (
  id         BIGSERIAL PRIMARY KEY,
  store_id   BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, name)
);

CREATE TABLE shipping_profile_rates (
  profile_id            BIGINT NOT NULL REFERENCES shipping_profiles(id) ON DELETE CASCADE,
  zone_id               BIGINT NOT NULL REFERENCES shipping_zones(id) ON DELETE CASCADE,
  first_item_cents      INTEGER NOT NULL CHECK (first_item_cents >= 0),
  additional_item_cents INTEGER NOT NULL CHECK (additional_item_cents >= 0),
  delivery_min_days     INTEGER CHECK (delivery_min_days > 0),
  delivery_max_days     INTEGER CHECK (delivery_max_days > 0),
  PRIMARY KEY (profile_id, zone_id)
);

ALTER TABLE stores
  ADD CONSTRAINT stores_default_profile_fk
  FOREIGN KEY (default_shipping_profile_id) REFERENCES shipping_profiles(id) ON DELETE SET NULL;

-- ── Catalog ───────────────────────────────────────────────────────────────
CREATE TABLE products (
  id                  BIGSERIAL PRIMARY KEY,
  store_id            BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  slug                TEXT NOT NULL CHECK (slug ~ '^[a-z0-9-]+$'),
  title               TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  option_names        TEXT[] NOT NULL DEFAULT '{Size}',
  shipping_profile_id BIGINT REFERENCES shipping_profiles(id) ON DELETE SET NULL,
  tax_code            TEXT NOT NULL DEFAULT 'txcd_30011000',  -- Stripe: clothing
  sort                INTEGER NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, slug)
);

CREATE TABLE variants (
  id            BIGSERIAL PRIMARY KEY,
  product_id    BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku           TEXT,
  options       JSONB NOT NULL DEFAULT '{}',   -- {"Size": "M", "Color": "Black"}
  price_cents   INTEGER NOT NULL CHECK (price_cents >= 0),
  weight_oz     NUMERIC(8,2),
  stock_on_hand INTEGER NOT NULL DEFAULT 0,    -- running total of inventory_movements
  sort          INTEGER NOT NULL DEFAULT 0,
  archived      BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX variants_product ON variants(product_id);

CREATE TABLE product_images (
  id               BIGSERIAL PRIMARY KEY,
  product_id       BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  bucket_key       TEXT NOT NULL,                -- key in the commerce-media bucket
  cached_path      TEXT NOT NULL,                -- relative to MEDIA_DIR, served at /media/<cached_path>
  content_type     TEXT NOT NULL,
  alt              TEXT NOT NULL DEFAULT '',
  sort             INTEGER NOT NULL DEFAULT 0,
  bucket_synced_at TIMESTAMPTZ,                  -- null = durable copy not written yet; retried by jobs
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX product_images_product ON product_images(product_id);

-- ── Orders ────────────────────────────────────────────────────────────────
CREATE TABLE orders (
  id                    BIGSERIAL PRIMARY KEY,
  store_id              BIGINT NOT NULL REFERENCES stores(id),
  number                INTEGER NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'paid', 'fulfilled', 'expired', 'canceled', 'refunded')),
  livemode              BOOLEAN,
  stripe_session_id     TEXT UNIQUE,
  stripe_payment_intent TEXT,
  email                 TEXT,
  ship_to               JSONB,                   -- {name, address:{line1,…,state,postal_code,country}}
  shipping_zone_id      BIGINT REFERENCES shipping_zones(id) ON DELETE SET NULL,
  subtotal_cents        INTEGER NOT NULL DEFAULT 0,
  shipping_cents        INTEGER NOT NULL DEFAULT 0,
  tax_cents             INTEGER NOT NULL DEFAULT 0,
  total_cents           INTEGER NOT NULL DEFAULT 0,
  refunded_cents        INTEGER NOT NULL DEFAULT 0,
  currency              TEXT NOT NULL,
  expires_at            TIMESTAMPTZ,
  paid_at               TIMESTAMPTZ,
  disputed_at           TIMESTAMPTZ,
  flag                  TEXT,                    -- human-readable reason this order needs a look
  confirmation_sent_at  TIMESTAMPTZ,
  shipped_email_sent_at TIMESTAMPTZ,
  archived_at           TIMESTAMPTZ,             -- test orders archived at launch
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, number)
);
CREATE INDEX orders_status ON orders(status, expires_at);
CREATE INDEX orders_payment_intent ON orders(stripe_payment_intent);

CREATE TABLE order_items (
  id               BIGSERIAL PRIMARY KEY,
  order_id         BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  variant_id       BIGINT REFERENCES variants(id) ON DELETE SET NULL,
  qty              INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents INTEGER NOT NULL,
  title            TEXT NOT NULL,        -- snapshot: product title
  variant_title    TEXT NOT NULL,        -- snapshot: "M / Black"
  sku              TEXT,
  shipping_profile_id BIGINT            -- snapshot of the profile used to price shipping
);
CREATE INDEX order_items_order ON order_items(order_id);

CREATE TABLE inventory_movements (
  id         BIGSERIAL PRIMARY KEY,
  variant_id BIGINT NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  delta      INTEGER NOT NULL,
  reason     TEXT NOT NULL CHECK (reason IN ('restock', 'sale', 'reserve', 'release', 'adjust')),
  order_id   BIGINT REFERENCES orders(id) ON DELETE SET NULL,
  note       TEXT,
  admin_user_id BIGINT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX inventory_movements_variant ON inventory_movements(variant_id, created_at DESC);

CREATE TABLE shipments (
  id               BIGSERIAL PRIMARY KEY,
  order_id         BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  carrier          TEXT NOT NULL,
  tracking         TEXT NOT NULL,
  label_cost_cents INTEGER,
  shipped_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE stripe_events (
  event_id     TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Last successful run of each scheduled job (nightly backup, …).
CREATE TABLE job_runs (
  name       TEXT PRIMARY KEY,
  last_ok_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

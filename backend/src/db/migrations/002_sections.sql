-- Storefront sections: named groups of products ("Hats", "Shirts") with an
-- optional intro paragraph, rendered in order on the store's home page.
-- A product with no section shows in a headerless group after the sections,
-- so stores that never create one look the same as before.

CREATE TABLE store_sections (
  id         BIGSERIAL PRIMARY KEY,
  store_id   BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  intro      TEXT NOT NULL DEFAULT '' CHECK (length(intro) <= 2000),
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX store_sections_store ON store_sections(store_id, sort);

-- Deleting a section drops its products back into the unsectioned group
-- rather than hiding them. Same-store is enforced in services/sections.js
-- (a plain FK can't express it).
ALTER TABLE products ADD COLUMN section_id BIGINT REFERENCES store_sections(id) ON DELETE SET NULL;
CREATE INDEX products_section ON products(section_id);

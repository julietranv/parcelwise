-- Up Migration

CREATE TYPE window_status AS ENUM ('open', 'returned', 'kept', 'expired');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  inbound_alias text NOT NULL UNIQUE,
  timezone      text NOT NULL DEFAULT 'America/Los_Angeles',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE retailers (
  id              serial PRIMARY KEY,
  name            text NOT NULL UNIQUE,
  sender_domains  text[] NOT NULL
);

CREATE TABLE return_policies (
  id              serial PRIMARY KEY,
  retailer_id     int NOT NULL REFERENCES retailers(id),
  window_days     int NOT NULL,
  clock_starts    text NOT NULL CHECK (clock_starts IN ('order', 'delivery')),
  holiday_rule    jsonb,
  source_url      text NOT NULL,
  effective_from  date NOT NULL,
  UNIQUE (retailer_id, effective_from)
);

CREATE TABLE orders (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id),
  retailer_id       int NOT NULL REFERENCES retailers(id),
  external_order_no text NOT NULL,
  ordered_at        timestamptz NOT NULL,
  total_cents       int,
  currency          char(3) DEFAULT 'USD',
  UNIQUE (user_id, retailer_id, external_order_no)
);

CREATE TABLE order_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  name        text NOT NULL,
  quantity    int NOT NULL DEFAULT 1,
  price_cents int
);

CREATE TABLE return_windows (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  policy_id   int REFERENCES return_policies(id),
  deadline_at timestamptz NOT NULL,
  status      window_status NOT NULL DEFAULT 'open'
);
CREATE INDEX return_windows_open ON return_windows (deadline_at) WHERE status = 'open';

-- Down Migration

DROP TABLE return_windows;
DROP TABLE order_items;
DROP TABLE orders;
DROP TABLE return_policies;
DROP TABLE retailers;
DROP TABLE users;
DROP TYPE window_status;

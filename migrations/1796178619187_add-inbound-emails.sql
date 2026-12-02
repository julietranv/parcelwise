-- Up Migration

CREATE TABLE inbound_emails (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id),
  message_id      text NOT NULL UNIQUE,
  s3_key          text NOT NULL,
  from_address    text NOT NULL,
  subject         text,
  received_at     timestamptz NOT NULL,
  parse_status    text NOT NULL DEFAULT 'pending',
  parser_version  text,
  error           text
);

ALTER TABLE orders
  ADD COLUMN source_email_id uuid REFERENCES inbound_emails(id);

-- Down Migration

ALTER TABLE orders
  DROP COLUMN source_email_id;

DROP TABLE inbound_emails;

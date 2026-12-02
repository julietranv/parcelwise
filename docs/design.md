# Order & Return Tracker: Design Doc

Copied from the design doc written on Nov 30, 2026. The architecture diagram there is described in text below.

## Overview

A backend that turns forwarded order emails into one timeline of orders, deliveries and return deadlines, and sends reminders before a return window closes.

**Problem.** Orders are spread across a dozen retailers and carriers, each return policy is different, and return windows expire unnoticed.

**Goals**

- Ingest order and shipping confirmation emails automatically, with no manual typing.
- Track every shipment until delivery, across carriers.
- Compute a return deadline per order from the retailer's policy and the delivery date.
- Remind the user 7 days, 2 days and on the day a window closes.
- Expose everything through a documented REST API.

**Non-goals for v1:** price-drop tracking, a mobile app, buying or returning items on the user's behalf.

**Why it reads well on a resume:** it is event-driven (email in, alerts out), integrates messy third-party data, and has correctness problems worth explaining: idempotency, deduplication, time zones and scheduling.

## Data sources

Email forwarding is the main input, carrier APIs fill in delivery status, and a policy table you maintain sets the return rules.

| Input | Approach | Why |
| --- | --- | --- |
| Order and shipping emails | A Gmail auto-forward rule sends retailer emails to a unique address per user, received by Amazon SES | No Gmail OAuth: [Google's Gmail scopes for reading mail are restricted](https://developers.google.com/gmail/api/auth/scopes) and need a security review for public apps. SES receiving needs a domain you own (about $12/yr) and runs only in some AWS regions. |
| Carrier tracking | Direct carrier APIs behind one adapter interface. Start with USPS and UPS. | [USPS, UPS, FedEx and DHL don't charge for API access](https://www.freightwaves.com/checkpoint/freight-shipping-api/), and all now use REST and OAuth 2.0. Use the new [USPS APIs](https://www.usps.com/business/web-tools-apis/documentation-updates.htm): the old Web Tools platform was retired on January 25, 2026. |
| Tracking push (optional) | One aggregator with webhooks, such as [Ship24](https://www.ship24.com/blog/best-shipment-tracking-api) | Its free tier includes API and webhooks for 10 shipments a month: enough to build and demo a webhook path next to polling. |
| Manual entry | `POST /orders` and `POST /shipments` | Covers in-store purchases and emails the parser can't read. |
| Return policies | A `return_policies` table seeded by hand for the retailers you use | Policies change. Store each with an effective date and a source URL, and check them before seeding. |

**Parsing strategy: a layered pipeline, not one parser per retailer.** Writing a parser for every store doesn't scale, so each email goes through four extraction layers in order. Each layer fills in fields the earlier ones missed, and whatever is still missing goes to a safety net.

1. **Structured data.** Many large retailers embed schema.org markup (`Order`, `ParcelDelivery`) as JSON-LD in their order and shipping emails. One parser reads it for every retailer that includes it.
2. **General patterns.** Carrier tracking-number formats (verified with the carrier's check digit where it has one), order numbers after labels like "Order #", and dates after phrases like "Arriving" or "Return by". A tracking number alone is enough for the carrier APIs to supply delivery status. The tracking-number pattern always runs, even when another layer succeeded, as a cross-check.
3. **Platform templates.** Most small shops run on a few e-commerce platforms (Shopify, for example), and shipping emails often come from shared notification services. One parser per platform covers many stores. A dedicated parser is added only for a large retailer that still slips through.
4. **AI fallback.** Only emails still missing required fields go to a language model (through Amazon Bedrock, if the account's plan includes it, so email data stays in the AWS account) with a strict JSON output format. Its output is never trusted directly: it is validated with Zod, every order and tracking number must appear verbatim in the email text, and tracking numbers must pass the carrier check digit.

**Safety net.** Emails that are still unresolved are marked `unrecognized`, and the user can fix or add orders through the API. `inbound_emails.parse_layer` records which layer succeeded, which gives a parse-coverage metric. The carrier is detected from the tracking number format, and every raw email is kept in S3 so an improved parser can reprocess old mail.

## Architecture

Four independent paths share one PostgreSQL database (on RDS): bursty background work runs on Lambda, and the always-on REST API runs on ECS Fargate.

1. **Ingest order emails:** Gmail forward rule → SES inbound → S3 bucket (raw emails) → Parser Lambda (layered extraction) → PostgreSQL
2. **Track shipments:** EventBridge schedule → Poller Lambda (adaptive checks) ↔ Carrier APIs (USPS, UPS); the poller writes events to PostgreSQL
3. **Serve the REST API:** Client (web app or curl) → Load balancer (HTTPS) → API service (Node on ECS Fargate) → PostgreSQL
4. **Send return reminders:** PostgreSQL → Scheduler Lambda (finds due rows) → SQS queue (with dead-letter queue) → Notifier Lambda → SES outbound → email to the user

Each path can fail and retry without affecting the others. The optional tracking webhooks enter through the same API service as path 3.

## Data model

Ten tables. Unique constraints do the deduplication work, so retries and repeated emails can never create duplicate rows.

```sql
CREATE TYPE shipment_status AS ENUM
  ('label_created','in_transit','out_for_delivery','delivered','exception','unknown');
CREATE TYPE window_status AS ENUM ('open','returned','kept','expired');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  inbound_alias text NOT NULL UNIQUE,          -- e.g. thuy-7f3k@orders.yourdomain.com
  timezone      text NOT NULL DEFAULT 'America/Los_Angeles',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE retailers (
  id              serial PRIMARY KEY,
  name            text NOT NULL UNIQUE,
  sender_domains  text[] NOT NULL              -- used to route an email to a parser
);

CREATE TABLE return_policies (
  id              serial PRIMARY KEY,
  retailer_id     int NOT NULL REFERENCES retailers(id),
  window_days     int NOT NULL,
  clock_starts    text NOT NULL CHECK (clock_starts IN ('order','delivery')),
  holiday_rule    jsonb,                       -- optional extended deadline for a date range
  source_url      text NOT NULL,
  effective_from  date NOT NULL,
  UNIQUE (retailer_id, effective_from)
);

CREATE TABLE inbound_emails (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id),
  message_id      text NOT NULL UNIQUE,        -- RFC 5322 Message-ID: a resent email is ignored
  s3_key          text NOT NULL,
  from_address    text NOT NULL,
  subject         text,
  received_at     timestamptz NOT NULL,
  parse_status    text NOT NULL DEFAULT 'pending', -- pending | parsed | unrecognized | failed
  parser_version  text,
  parse_layer     text,                        -- structured_data | patterns | platform | ai; NULL if unrecognized
  error           text
);

CREATE TABLE orders (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id),
  retailer_id       int NOT NULL REFERENCES retailers(id),
  external_order_no text NOT NULL,
  ordered_at        timestamptz NOT NULL,
  total_cents       int,
  currency          char(3) DEFAULT 'USD',
  source_email_id   uuid REFERENCES inbound_emails(id),
  UNIQUE (user_id, retailer_id, external_order_no)  -- order + shipping emails merge here
);

CREATE TABLE order_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  name        text NOT NULL,
  quantity    int NOT NULL DEFAULT 1,
  price_cents int
);

CREATE TABLE shipments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id           uuid REFERENCES orders(id),
  carrier            text NOT NULL,             -- usps | ups | fedex | other
  tracking_number    text NOT NULL,
  status             shipment_status NOT NULL DEFAULT 'unknown',
  estimated_delivery date,
  delivered_at       timestamptz,
  next_check_at      timestamptz,               -- adaptive polling schedule; NULL = stop
  UNIQUE (carrier, tracking_number)
);
CREATE INDEX shipments_due ON shipments (next_check_at) WHERE next_check_at IS NOT NULL;

CREATE TABLE shipment_events (
  id           bigserial PRIMARY KEY,
  shipment_id  uuid NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  occurred_at  timestamptz NOT NULL,
  status       shipment_status NOT NULL,
  location     text,
  description  text,
  raw          jsonb,
  UNIQUE (shipment_id, occurred_at, status)     -- re-polling never duplicates events
);

CREATE TABLE return_windows (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  policy_id   int REFERENCES return_policies(id),
  deadline_at timestamptz NOT NULL,             -- end of day in the user's time zone
  status      window_status NOT NULL DEFAULT 'open'
);
CREATE INDEX return_windows_open ON return_windows (deadline_at) WHERE status = 'open';

CREATE TABLE reminders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_window_id uuid NOT NULL REFERENCES return_windows(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('7d','2d','day_of')),
  send_at          timestamptz NOT NULL,
  sent_at          timestamptz,
  UNIQUE (return_window_id, kind)               -- each reminder exists once
);
```

The deadline is derived, not typed: `deadline_at` = the order or delivery date (per `clock_starts`) + `window_days`, at 11:59 pm in the user's time zone. It is recomputed when a delivery event arrives or the policy changes.

## REST API

Versioned under `/v1`, JSON in and out, JWT auth (Amazon Cognito or your own), cursor pagination on every list, and an OpenAPI spec generated from the route schemas.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/v1/me` | Profile, time zone and the inbound forwarding address |
| GET | `/v1/orders?status=&retailer=&cursor=` | List orders, newest first |
| GET | `/v1/orders/:id` | One order with items, shipments and its return window |
| POST | `/v1/orders` | Add an order by hand (in-store or unparsed) |
| PATCH | `/v1/orders/:id` | Fix parsed fields |
| GET | `/v1/shipments?status=in_transit` | Packages on the way |
| POST | `/v1/shipments` | Add a tracking number; carrier detected if omitted |
| GET | `/v1/shipments/:id/events` | Tracking timeline |
| GET | `/v1/returns?due_within=7d` | Open return windows, soonest first |
| PATCH | `/v1/returns/:id` | Mark `returned` or `kept`, which cancels pending reminders |
| GET | `/v1/retailers/:id/policy` | The current return policy and its source |
| GET | `/v1/emails?parse_status=unrecognized` | Emails the parser couldn't read |
| POST | `/v1/emails/:id/reprocess` | Re-run parsing after a parser fix |
| POST | `/v1/webhooks/tracking/:provider` | Tracking push from an aggregator, signature verified |
| GET | `/health` | Liveness for the load balancer |

Write endpoints accept an `Idempotency-Key` header, so a retried request returns the first result instead of creating a second order.

## Hard problems and design decisions

These are the parts interviewers will ask about. Write each one up in the README with the alternative you rejected.

1. **Idempotent ingestion.** S3 events are delivered at least once, and users forward the same email twice. The `message_id` unique constraint plus `INSERT … ON CONFLICT DO NOTHING` makes a repeat a no-op.
2. **Merging out-of-order emails.** The shipping email can arrive before the order email, and one order can ship in several boxes. Upsert orders on `(user_id, retailer_id, external_order_no)`, and attach any number of shipments to an order.
3. **Parsing thousands of retailers.** Per-retailer parsers don't scale, so extraction is layered: structured data, general patterns, platform templates, then a verified AI fallback (see Parsing strategy). Templates still change without notice, so keep the raw email in S3, record `parser_version` and `parse_layer`, flag `unrecognized` emails instead of failing silently, and test every layer against saved, redacted sample emails.
4. **Normalizing carriers.** Each carrier has its own status codes. A `CarrierAdapter` interface (`detect`, `track`) maps them all onto one `shipment_status` enum, so the rest of the code never sees carrier formats.
5. **Adaptive polling.** Check in-transit packages every few hours, out-for-delivery packages more often, and stop at `delivered`. The poller claims due rows with `SELECT … FOR UPDATE SKIP LOCKED`, so parallel workers never check the same package, and backs off on HTTP 429.
6. **Time zones.** Store `timestamptz`, compute deadlines as end of day in the user's zone, and test the daylight-saving edges. "Returnable through Jan 30" must mean Jan 30 where the user lives.
7. **Reminders sent exactly once.** The unique `(return_window_id, kind)` row is created when the window is computed. The scheduler enqueues due rows to SQS, and the notifier sets `sent_at` in the same transaction as the send record. Retries skip rows that already have `sent_at`; failures land in a dead-letter queue.
8. **Untrusted input to an AI model.** Anyone can email the forwarding address, including text written to manipulate the model (prompt injection). The model only returns data in a fixed schema and never takes actions, and every value it returns is checked against the source email before it is saved.
9. **Privacy.** Emails contain names and home addresses. Encrypt the S3 bucket (SSE-KMS), expire raw emails after 90 days with a lifecycle rule, keep secrets in Secrets Manager, and never commit real emails: test fixtures are redacted.

**Lambda vs. ECS.** The API runs on ECS Fargate: steady traffic, long-lived database connections and no cold starts. The bursty background jobs (parsing, polling, reminders) run on Lambda. Being able to explain that split is worth more than using either one everywhere.

## Build plan

Five milestones, each one demoable on its own, so the project is resume-ready after milestone 3 even if you stop there.

1. **Core API, local only.** TypeScript API and Postgres in Docker, migrations, manual orders and shipments, return-deadline calculation, unit and integration tests.
2. **Email ingestion.** SES receiving on a subdomain, S3 bucket, parser Lambda with the layered extraction pipeline (patterns, structured data, verified AI fallback, then one or two platform templates), the reprocess endpoint.
3. **Shipment tracking.** USPS and UPS adapters, the EventBridge-scheduled poller with adaptive `next_check_at`, the events timeline.
4. **Reminders.** Scheduler Lambda, SQS queue with a dead-letter queue, SES outbound emails, mark-as-returned.
5. **Production polish.** Everything in AWS CDK, GitHub Actions CI/CD, CloudWatch alarms and a billing alarm, OpenAPI docs, README with the architecture diagram and a short demo video.

| Concern | Choice |
| --- | --- |
| Web framework | Fastify (built-in JSON schema validation, generates OpenAPI) |
| Validation | Zod |
| Database access and migrations | Plain SQL with the `pg` driver; `.sql` migrations run by `node-pg-migrate` (no ORM, to keep queries explicit) |
| Tests | Vitest, plus Testcontainers for a real Postgres in integration tests |
| Infrastructure | AWS CDK in TypeScript |
| CI/CD | GitHub Actions: lint, test, `cdk diff` on PRs, deploy on merge |
| Observability | Structured JSON logs, CloudWatch metrics for parse failures and reminder lag |

**Resume bullets to aim for** (replace the numbers with what you measure):

- Built an order and return-window tracker (Node.js, TypeScript, PostgreSQL, AWS Lambda/ECS/SES/SQS) that turns forwarded emails into a unified order and delivery timeline.
- Designed idempotent, event-driven email ingestion (SES → S3 → Lambda) with a layered parser (structured data, patterns, platform templates, verified AI fallback) and reprocessing, parsing N% of order emails across M retailers.
- Delivered return-deadline reminders exactly once using SQS, dead-letter queues and database uniqueness constraints; infrastructure fully defined in AWS CDK with CI/CD.

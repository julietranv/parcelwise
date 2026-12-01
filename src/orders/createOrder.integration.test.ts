import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDatabase } from '../test-support/testDatabase.js';
import {
  createOrder,
  DuplicateOrderError,
  UserNotFoundError,
} from './createOrder.js';

describe('createOrder (integration)', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>;
  let userId: string;
  let retailerId: number;

  beforeAll(async () => {
    db = await startTestDatabase();

    const userResult = await db.pool.query(
      `INSERT INTO users (email, inbound_alias, timezone)
       VALUES ($1, $2, $3) RETURNING id`,
      [
        'integration-test@example.com',
        'integration-test-alias',
        'America/Los_Angeles',
      ],
    );
    userId = userResult.rows[0].id;

    const retailerResult = await db.pool.query(
      `INSERT INTO retailers (name, sender_domains)
       VALUES ($1, $2) RETURNING id`,
      ['Integration Test Retailer', ['integration-test.example.com']],
    );
    retailerId = retailerResult.rows[0].id;

    await db.pool.query(
      `INSERT INTO return_policies (retailer_id, window_days, clock_starts, source_url, effective_from)
       VALUES ($1, 30, 'order', 'https://integration-test.example.com/returns', '2026-01-01')`,
      [retailerId],
    );
  }, 60_000);

  afterAll(async () => {
    await db.stop();
  });

  it('creates an order, its items, and a return window in one transaction', async () => {
    const order = await createOrder(db.pool, {
      user_id: userId,
      retailer_id: retailerId,
      external_order_no: 'INT-TEST-1',
      ordered_at: '2026-07-01T20:00:00Z',
      items: [{ name: 'Widget', quantity: 2, price_cents: 500 }],
    });

    expect(order.external_order_no).toBe('INT-TEST-1');
    expect(order.items).toHaveLength(1);
    expect(order.return_window).not.toBeNull();
    expect(order.return_window.status).toBe('open');
  });

  it('rejects an order for an unknown user', async () => {
    await expect(
      createOrder(db.pool, {
        user_id: '00000000-0000-4000-8000-000000000000',
        retailer_id: retailerId,
        external_order_no: 'INT-TEST-NO-USER',
        ordered_at: '2026-07-01T20:00:00Z',
        items: [],
      }),
    ).rejects.toThrow(UserNotFoundError);
  });

  it('rejects a duplicate order for the same user, retailer and order number', async () => {
    await createOrder(db.pool, {
      user_id: userId,
      retailer_id: retailerId,
      external_order_no: 'INT-TEST-DUP',
      ordered_at: '2026-07-01T20:00:00Z',
      items: [],
    });

    await expect(
      createOrder(db.pool, {
        user_id: userId,
        retailer_id: retailerId,
        external_order_no: 'INT-TEST-DUP',
        ordered_at: '2026-07-01T20:00:00Z',
        items: [],
      }),
    ).rejects.toThrow(DuplicateOrderError);
  });

  it('rolls back the whole transaction when order creation fails partway through', async () => {
    const before = await db.pool.query('SELECT count(*) FROM order_items');

    await expect(
      createOrder(db.pool, {
        user_id: userId,
        retailer_id: retailerId,
        external_order_no: 'INT-TEST-DUP', // already exists from the previous test
        ordered_at: '2026-07-01T20:00:00Z',
        items: [{ name: 'Should never be inserted', quantity: 1 }],
      }),
    ).rejects.toThrow(DuplicateOrderError);

    const after = await db.pool.query('SELECT count(*) FROM order_items');
    expect(after.rows[0].count).toBe(before.rows[0].count);
  });
});

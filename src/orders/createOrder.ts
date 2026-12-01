import type { Pool, PoolClient } from 'pg';
import { calculateReturnDeadline } from '../returns/calculateReturnDeadline.js';
import type { CreateOrderInput } from './schemas.js';

export class UserNotFoundError extends Error {}
export class DuplicateOrderError extends Error {}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23505'
  );
}

async function insertOrder(client: PoolClient, input: CreateOrderInput) {
  try {
    const result = await client.query(
      `INSERT INTO orders (user_id, retailer_id, external_order_no, ordered_at, total_cents, currency)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'USD'))
       RETURNING id, user_id, retailer_id, external_order_no, ordered_at, total_cents, currency`,
      [
        input.user_id,
        input.retailer_id,
        input.external_order_no,
        input.ordered_at,
        input.total_cents ?? null,
        input.currency ?? null,
      ],
    );
    return result.rows[0];
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new DuplicateOrderError(
        `Order ${input.external_order_no} already exists for this user and retailer`,
      );
    }
    throw err;
  }
}

async function insertOrderItems(
  client: PoolClient,
  orderId: string,
  items: CreateOrderInput['items'],
) {
  const rows = [];
  for (const item of items) {
    const result = await client.query(
      `INSERT INTO order_items (order_id, name, quantity, price_cents)
       VALUES ($1, $2, $3, $4)
       RETURNING id, order_id, name, quantity, price_cents`,
      [orderId, item.name, item.quantity, item.price_cents ?? null],
    );
    rows.push(result.rows[0]);
  }
  return rows;
}

async function findApplicablePolicy(
  client: PoolClient,
  retailerId: number,
  orderedAt: string,
) {
  const result = await client.query(
    `SELECT id, window_days, clock_starts
     FROM return_policies
     WHERE retailer_id = $1 AND effective_from <= $2::date
     ORDER BY effective_from DESC
     LIMIT 1`,
    [retailerId, orderedAt],
  );
  return result.rows[0] as
    | { id: number; window_days: number; clock_starts: 'order' | 'delivery' }
    | undefined;
}

async function insertReturnWindow(
  client: PoolClient,
  orderId: string,
  policyId: number,
  deadlineAt: Date,
) {
  const result = await client.query(
    `INSERT INTO return_windows (order_id, policy_id, deadline_at)
     VALUES ($1, $2, $3)
     RETURNING id, order_id, policy_id, deadline_at, status`,
    [orderId, policyId, deadlineAt],
  );
  return result.rows[0];
}

export async function createOrder(pool: Pool, input: CreateOrderInput) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const userResult = await client.query<{ timezone: string }>(
      'SELECT timezone FROM users WHERE id = $1',
      [input.user_id],
    );
    const user = userResult.rows[0];
    if (!user) {
      throw new UserNotFoundError(`No user with id ${input.user_id}`);
    }

    const order = await insertOrder(client, input);
    const items = await insertOrderItems(client, order.id, input.items);

    // Return windows can only be computed up front when the policy's clock
    // starts at order time. A delivery-start policy has no delivery date
    // yet at order creation — milestone 3 (shipment tracking) will create
    // the return window once a delivery event arrives.
    const policy = await findApplicablePolicy(
      client,
      input.retailer_id,
      input.ordered_at,
    );
    let returnWindow = null;
    if (policy && policy.clock_starts === 'order') {
      const deadlineAt = calculateReturnDeadline(
        new Date(input.ordered_at),
        policy.window_days,
        user.timezone,
      );
      returnWindow = await insertReturnWindow(
        client,
        order.id,
        policy.id,
        deadlineAt,
      );
    }

    await client.query('COMMIT');
    return { ...order, items, return_window: returnWindow };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import {
  createOrder,
  DuplicateOrderError,
  UserNotFoundError,
} from '../orders/createOrder.js';
import { createOrderSchema } from '../orders/schemas.js';

const orderIdParamsSchema = z.object({ id: z.uuid() });

export function registerOrderRoutes(app: FastifyInstance) {
  app.post('/v1/orders', async (request, reply) => {
    const parsed = createOrderSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .status(400)
        .send({ error: 'invalid_request', details: parsed.error.issues });
    }

    try {
      const order = await createOrder(pool, parsed.data);
      return reply.status(201).send(order);
    } catch (err) {
      if (err instanceof UserNotFoundError) {
        return reply
          .status(404)
          .send({ error: 'user_not_found', message: err.message });
      }
      if (err instanceof DuplicateOrderError) {
        return reply
          .status(409)
          .send({ error: 'duplicate_order', message: err.message });
      }
      throw err;
    }
  });

  app.get('/v1/orders', async () => {
    const result = await pool.query(
      `SELECT id, user_id, retailer_id, external_order_no, ordered_at, total_cents, currency
       FROM orders
       ORDER BY ordered_at DESC`,
    );
    return result.rows;
  });

  app.get('/v1/orders/:id', async (request, reply) => {
    const parsedParams = orderIdParamsSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.status(400).send({ error: 'invalid_request' });
    }
    const { id } = parsedParams.data;

    const orderResult = await pool.query(
      `SELECT id, user_id, retailer_id, external_order_no, ordered_at, total_cents, currency
       FROM orders WHERE id = $1`,
      [id],
    );
    const order = orderResult.rows[0];
    if (!order) {
      return reply.status(404).send({ error: 'not_found' });
    }

    const itemsResult = await pool.query(
      `SELECT id, order_id, name, quantity, price_cents
       FROM order_items WHERE order_id = $1`,
      [id],
    );

    const windowResult = await pool.query(
      `SELECT id, order_id, policy_id, deadline_at, status
       FROM return_windows WHERE order_id = $1`,
      [id],
    );

    return {
      ...order,
      items: itemsResult.rows,
      return_window: windowResult.rows[0] ?? null,
    };
  });
}

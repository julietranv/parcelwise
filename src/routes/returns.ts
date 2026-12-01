import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db/pool.js';

const listReturnsQuerySchema = z.object({
  due_within: z
    .string()
    .regex(/^\d+d$/)
    .optional(),
});

export function registerReturnRoutes(app: FastifyInstance) {
  app.get('/v1/returns', async (request, reply) => {
    const parsedQuery = listReturnsQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return reply.status(400).send({
        error: 'invalid_request',
        message: 'due_within must look like "7d"',
      });
    }

    const dueWithinDays = parsedQuery.data.due_within
      ? Number(parsedQuery.data.due_within.slice(0, -1))
      : null;

    const result = dueWithinDays
      ? await pool.query(
          `SELECT id, order_id, policy_id, deadline_at, status
           FROM return_windows
           WHERE status = 'open' AND deadline_at <= now() + ($1 || ' days')::interval
           ORDER BY deadline_at ASC`,
          [dueWithinDays],
        )
      : await pool.query(
          `SELECT id, order_id, policy_id, deadline_at, status
           FROM return_windows
           WHERE status = 'open'
           ORDER BY deadline_at ASC`,
        );

    return result.rows;
  });
}

import { z } from 'zod';

export const createOrderItemSchema = z.object({
  name: z.string().min(1),
  quantity: z.number().int().positive().default(1),
  price_cents: z.number().int().nonnegative().optional(),
});

export const createOrderSchema = z.object({
  user_id: z.uuid(),
  retailer_id: z.number().int().positive(),
  external_order_no: z.string().min(1),
  ordered_at: z.iso.datetime(),
  total_cents: z.number().int().nonnegative().optional(),
  currency: z.string().length(3).optional(),
  items: z.array(createOrderItemSchema).default([]),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

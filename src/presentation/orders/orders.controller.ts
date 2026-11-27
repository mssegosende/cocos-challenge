import type { Request, Response } from 'express';
import type { z } from 'zod';
import type { PlacedOrder } from '../../domain/order';
import type { PlaceOrder } from '../../domain/use-cases/place-order';
import { placeOrderSchema } from './place-order.schema';

export function createOrdersController(placeOrder: PlaceOrder) {
  return {
    async place(request: Request, response: Response): Promise<void> {
      const parsed = placeOrderSchema.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ error: 'Invalid request', fields: toFieldErrors(parsed.error) });
        return;
      }
      // Valid requests are always stored, REJECTED included: 201 either way.
      const placed = await placeOrder.execute(parsed.data);
      response.status(201).json(toOrderResponse(placed));
    },
  };
}

// Money as strings with 2 decimals: a JSON number becomes a float on arrival.
function toOrderResponse({ order, reason }: PlacedOrder) {
  return {
    id: order.id,
    instrumentId: order.instrumentId,
    side: order.side,
    type: order.type,
    size: order.size,
    price: order.price === null ? null : order.price.toFixed(2),
    status: order.status,
    datetime: order.datetime.toISOString(),
    ...(reason === undefined ? {} : { reason }),
  };
}

// Field names and messages only, never the values sent.
function toFieldErrors(error: z.ZodError) {
  return error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({ field: key, message: 'Unknown field' }));
    }
    return [{ field: issue.path.length === 0 ? 'body' : issue.path.join('.'), message: issue.message }];
  });
}

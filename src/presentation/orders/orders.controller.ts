import type { Request, Response } from 'express';
import type { PlacedOrder } from '../../domain/order';
import type { PlaceOrder } from '../../domain/use-cases/place-order';
import { toTwoDecimals } from '../decimal-format';
import { toFieldErrors } from '../field-errors';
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

function toOrderResponse({ order, reason }: PlacedOrder) {
  return {
    id: order.id,
    instrumentId: order.instrumentId,
    side: order.side,
    type: order.type,
    size: order.size,
    price: toTwoDecimals(order.price),
    status: order.status,
    datetime: order.datetime.toISOString(),
    ...(reason === undefined ? {} : { reason }),
  };
}

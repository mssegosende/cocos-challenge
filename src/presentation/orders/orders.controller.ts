import type { Request, Response } from 'express';
import type { RejectionReason, StoredOrder } from '../../domain/order';
import type { CancelOrder } from '../../domain/use-cases/cancel-order';
import type { PlaceOrder } from '../../domain/use-cases/place-order';
import { toTwoDecimals } from '../decimal-format';
import { toFieldErrors } from '../field-errors';
import { cancelOrderBodySchema, cancelOrderParamsSchema } from './cancel-order.schema';
import { IDEMPOTENCY_KEY_FIELD, readIdempotencyKey } from './idempotency-key';
import { placeOrderSchema } from './place-order.schema';

export function createOrdersController(placeOrder: PlaceOrder, cancelOrder: CancelOrder) {
  return {
    place: async (request: Request, response: Response): Promise<void> => {
      const idempotencyKey = readIdempotencyKey(request);
      const parsed = placeOrderSchema.safeParse(request.body);
      if (!idempotencyKey.success || !parsed.success) {
        const fields = [
          ...(idempotencyKey.success ? [] : [{ field: IDEMPOTENCY_KEY_FIELD, message: idempotencyKey.message }]),
          ...(parsed.success ? [] : toFieldErrors(parsed.error)),
        ];
        response.status(400).json({ error: 'Invalid request', fields });
        return;
      }
      // Valid requests are always stored, REJECTED included: 201 either way, also for a replay.
      const placed = await placeOrder.execute(parsed.data, idempotencyKey.key);
      if (placed.replayed) {
        response.setHeader('Idempotent-Replayed', 'true');
      }
      response.status(201).json(toOrderResponse(placed.order, placed.reason));
    },

    cancel: async (request: Request, response: Response): Promise<void> => {
      const params = cancelOrderParamsSchema.safeParse(request.params);
      // Without a JSON body Express leaves it undefined: {} reports the missing userId by name.
      const body = cancelOrderBodySchema.safeParse(request.body ?? {});
      if (!params.success || !body.success) {
        const fields = [
          ...(params.success ? [] : toFieldErrors(params.error)),
          ...(body.success ? [] : toFieldErrors(body.error)),
        ];
        response.status(400).json({ error: 'Invalid request', fields });
        return;
      }
      const cancelled = await cancelOrder.execute({ orderId: params.data.id, userId: body.data.userId });
      response.status(200).json(toOrderResponse(cancelled));
    },
  };
}

function toOrderResponse(order: StoredOrder, reason?: RejectionReason) {
  return {
    id: order.id,
    instrumentId: order.instrumentId,
    side: order.side,
    type: order.type,
    size: order.size,
    price: toTwoDecimals(order.price),
    status: order.status,
    datetime: order.datetime === null ? null : order.datetime.toISOString(),
    ...(reason === undefined ? {} : { reason }),
  };
}

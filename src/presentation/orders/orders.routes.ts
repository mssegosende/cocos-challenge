import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { DataSource } from 'typeorm';
import { IdempotencyUnavailableError } from '../../domain/errors';
import { CancelOrder } from '../../domain/use-cases/cancel-order';
import { PlaceOrder } from '../../domain/use-cases/place-order';
import { TypeOrmOrderStore } from '../../infrastructure/typeorm-order-store';
import { createOrdersController } from './orders.controller';

export function createOrdersRouter(
  dataSource: DataSource,
  idempotencyTableExists: boolean,
  balanceSnapshots: boolean,
): Router {
  const orderStore = new TypeOrmOrderStore(dataSource, { balanceSnapshots });
  const ordersController = createOrdersController(new PlaceOrder(orderStore), new CancelOrder(orderStore));

  // Every valid order is stored, even a REJECTED one: a client in a loop would fill the table.
  // Cancelling shares the counter: a loop that places and cancels gets no extra room.
  // Created per router, so each server (and each test) starts with its own counter.
  const orderWriteRateLimit = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests' },
  });

  const router = Router();
  if (idempotencyTableExists) {
    router.post('/', orderWriteRateLimit, ordersController.place);
  } else {
    // Without the table no order could be stored safely: answer 501 before opening any transaction.
    router.post('/', orderWriteRateLimit, () => {
      throw new IdempotencyUnavailableError();
    });
  }
  router.post('/:id/cancel', orderWriteRateLimit, ordersController.cancel);
  return router;
}

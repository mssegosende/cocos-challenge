import express, { type Express } from 'express';
import helmet from 'helmet';
import type { DataSource } from 'typeorm';
import { createHealthRouter } from './health/health.routes';
import { createInstrumentsRouter } from './instruments/instruments.routes';
import { errorHandler } from './middlewares/error-handler';
import { notFoundHandler } from './middlewares/not-found';
import { createOrdersRouter } from './orders/orders.routes';
import { createPortfolioRouter } from './portfolio/portfolio.routes';

export interface ServerOptions {
  // Checked once at startup: placing orders needs idempotency_keys.
  idempotencyTableExists: boolean;
}

export function createServer(dataSource: DataSource, { idempotencyTableExists }: ServerOptions): Express {
  const server = express();

  server.use(helmet());
  server.use(express.json({ limit: '10kb' }));
  server.use('/api/health', createHealthRouter(dataSource));
  server.use('/api/v1/instruments', createInstrumentsRouter(dataSource));
  server.use('/api/v1/orders', createOrdersRouter(dataSource, idempotencyTableExists));
  server.use('/api/v1/portfolio', createPortfolioRouter(dataSource));
  server.use(notFoundHandler);
  server.use(errorHandler);

  return server;
}

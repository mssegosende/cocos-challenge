import express, { type Express } from 'express';
import helmet from 'helmet';
import type { DataSource } from 'typeorm';
import { logger as sharedLogger, type Logger } from '../shared/logger';
import { createDocsRouter } from './docs/docs.routes';
import { createHealthRouter } from './health/health.routes';
import { createInstrumentsRouter } from './instruments/instruments.routes';
import { createErrorHandler } from './middlewares/error-handler';
import { notFoundHandler } from './middlewares/not-found';
import { createRequestLogging } from './middlewares/request-logging';
import { createOrdersRouter } from './orders/orders.routes';
import { createPortfolioRouter } from './portfolio/portfolio.routes';

export interface ServerOptions {
  // Checked once at startup: placing orders needs idempotency_keys.
  idempotencyTableExists: boolean;
  // Only where the API is the only writer of orders: decided at startup from BALANCE_SNAPSHOT and the tables.
  balanceSnapshots?: boolean;
  logger?: Logger;
}

export function createServer(
  dataSource: DataSource,
  { idempotencyTableExists, balanceSnapshots = false, logger = sharedLogger }: ServerOptions,
): Express {
  const server = express();

  // First, so the 400 and 413 from express.json get their line and request id too.
  server.use(createRequestLogging(logger));
  server.use(helmet());
  server.use(express.json({ limit: '10kb' }));
  server.use('/api/health', createHealthRouter(dataSource));
  server.use('/api/docs', createDocsRouter());
  server.use('/api/v1/instruments', createInstrumentsRouter(dataSource));
  server.use('/api/v1/orders', createOrdersRouter(dataSource, idempotencyTableExists, balanceSnapshots));
  server.use('/api/v1/portfolio', createPortfolioRouter(dataSource, balanceSnapshots));
  server.use(notFoundHandler);
  server.use(createErrorHandler(logger));

  return server;
}

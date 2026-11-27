import express, { type Express } from 'express';
import helmet from 'helmet';
import type { DataSource } from 'typeorm';
import { createHealthRouter } from './health/health.routes';

export function createServer(dataSource: DataSource): Express {
  const server = express();

  server.use(helmet());
  server.use('/api/health', createHealthRouter(dataSource));

  return server;
}

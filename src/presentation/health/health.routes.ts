import { Router } from 'express';
import type { DataSource } from 'typeorm';

export function createHealthRouter(dataSource: DataSource): Router {
  const router = Router();

  router.get('/', async (_request, response) => {
    try {
      await dataSource.query('SELECT 1');
      response.status(200).json({ status: 'ok', db: 'up' });
    } catch {
      response.status(503).json({ status: 'error', db: 'down' });
    }
  });

  return router;
}

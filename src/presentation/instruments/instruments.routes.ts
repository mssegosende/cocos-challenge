import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { SearchInstruments } from '../../domain/use-cases/search-instruments';
import { TypeOrmInstrumentStore } from '../../infrastructure/typeorm-instrument-store';
import { createInstrumentsController } from './instruments.controller';

export function createInstrumentsRouter(dataSource: DataSource): Router {
  const instrumentsController = createInstrumentsController(
    new SearchInstruments(new TypeOrmInstrumentStore(dataSource)),
  );

  const router = Router();
  router.get('/', instrumentsController.search);
  return router;
}

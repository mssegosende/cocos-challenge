import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { GetPortfolio } from '../../domain/use-cases/get-portfolio';
import { TypeOrmOrderStore } from '../../infrastructure/typeorm-order-store';
import { createPortfolioController } from './portfolio.controller';

export function createPortfolioRouter(dataSource: DataSource, balanceSnapshots: boolean): Router {
  const portfolioController = createPortfolioController(
    new GetPortfolio(new TypeOrmOrderStore(dataSource, { balanceSnapshots })),
  );

  const router = Router();
  router.get('/:userId', portfolioController.get);
  return router;
}

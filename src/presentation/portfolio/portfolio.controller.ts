import type { Request, Response } from 'express';
import type { Portfolio } from '../../domain/portfolio';
import type { GetPortfolio } from '../../domain/use-cases/get-portfolio';
import { toTwoDecimals } from '../decimal-format';
import { toFieldErrors } from '../field-errors';
import { portfolioParamsSchema } from './portfolio.schema';

export function createPortfolioController(getPortfolio: GetPortfolio) {
  return {
    get: async (request: Request, response: Response): Promise<void> => {
      const parsed = portfolioParamsSchema.safeParse(request.params);
      if (!parsed.success) {
        response.status(400).json({ error: 'Invalid request', fields: toFieldErrors(parsed.error) });
        return;
      }
      const portfolio = await getPortfolio.execute(parsed.data.userId);
      response.status(200).json(toPortfolioResponse(portfolio));
    },
  };
}

function toPortfolioResponse(portfolio: Portfolio) {
  return {
    totalValue: portfolio.totalValue.toFixed(2),
    availableCash: portfolio.availableCash.toFixed(2),
    positions: portfolio.positions.map((position) => ({
      instrumentId: position.instrumentId,
      ticker: position.ticker,
      name: position.name,
      quantity: position.quantity,
      availableQuantity: position.availableQuantity,
      avgPrice: toTwoDecimals(position.avgPrice),
      lastPrice: toTwoDecimals(position.lastPrice),
      marketValue: toTwoDecimals(position.marketValue),
      gain: toTwoDecimals(position.gain),
      totalReturnPct: toTwoDecimals(position.totalReturnPct),
      dailyReturnPct: toTwoDecimals(position.dailyReturnPct),
    })),
  };
}

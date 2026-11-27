import { NotFoundError } from '../errors';
import { buildPortfolio, tradedInstrumentIds, type Portfolio } from '../portfolio';
import type { PortfolioStore } from '../ports/portfolio-store';

export class GetPortfolio {
  constructor(private readonly portfolioStore: PortfolioStore) {}

  async execute(userId: number): Promise<Portfolio> {
    if (!(await this.portfolioStore.userExists(userId))) {
      throw new NotFoundError('User');
    }

    const ledgerOrders = await this.portfolioStore.listLedgerOrders(userId);
    const instrumentIds = tradedInstrumentIds(ledgerOrders);
    const [instruments, latestPrices] = await Promise.all([
      this.portfolioStore.findInstruments(instrumentIds),
      this.portfolioStore.findLatestPrices(instrumentIds),
    ]);
    return buildPortfolio(ledgerOrders, instruments, latestPrices);
  }
}

import { Brackets, type DataSource } from 'typeorm';
import { InstrumentEntity } from '../data/entities/instrument.entity';
import { STOCK_INSTRUMENT_TYPE } from '../domain/order';
import type { InstrumentInfo, LatestPrice } from '../domain/portfolio';
import type { InstrumentStore } from '../domain/ports/instrument-store';
import { findLatestPrices } from './latest-prices';

// The user's text is matched literally. Backslash first: escaping it after % and _ would escape their escapes again.
export function toContainsPattern(query: string): string {
  const escaped = query.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
  return `%${escaped}%`;
}

export class TypeOrmInstrumentStore implements InstrumentStore {
  constructor(private readonly dataSource: DataSource) {}

  async searchStocks(query: string): Promise<InstrumentInfo[]> {
    // Only what can be traded: BUY and SELL apply to stocks, so ARS (MONEDA) never shows up.
    const search = this.dataSource
      .getRepository(InstrumentEntity)
      .createQueryBuilder('instrument')
      .where('instrument.type = :stockType', { stockType: STOCK_INSTRUMENT_TYPE })
      .orderBy('instrument.ticker');

    if (query !== '') {
      const pattern = toContainsPattern(query);
      search.andWhere(
        new Brackets((match) =>
          match
            .where("instrument.ticker ILIKE :pattern ESCAPE '\\'", { pattern })
            .orWhere("instrument.name ILIKE :pattern ESCAPE '\\'", { pattern }),
        ),
      );
    }

    const instruments = await search.getMany();
    return instruments.map((instrument) => ({ id: instrument.id, ticker: instrument.ticker, name: instrument.name }));
  }

  findLatestPrices(instrumentIds: number[]): Promise<LatestPrice[]> {
    return findLatestPrices(this.dataSource, instrumentIds);
  }
}

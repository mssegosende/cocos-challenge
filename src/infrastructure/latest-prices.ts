import type { DataSource } from 'typeorm';
import { MarketDataEntity } from '../data/entities/market-data.entity';
import type { LatestPrice } from '../domain/portfolio';

// One query for every instrument, so a list never runs one query per row.
export async function findLatestPrices(dataSource: DataSource, instrumentIds: number[]): Promise<LatestPrice[]> {
  if (instrumentIds.length === 0) {
    return [];
  }
  // Rows without a date are skipped: ORDER BY date DESC would put them first.
  // id DESC breaks ties, so the latest price is always the same row even without the optional UNIQUE.
  const rows = await dataSource
    .getRepository(MarketDataEntity)
    .createQueryBuilder('marketData')
    .distinctOn(['marketData.instrumentId'])
    .where('marketData.instrumentId IN (:...instrumentIds)', { instrumentIds })
    .andWhere('marketData.date IS NOT NULL')
    .orderBy('marketData.instrumentId')
    .addOrderBy('marketData.date', 'DESC')
    .addOrderBy('marketData.id', 'DESC')
    .getMany();
  return rows.flatMap((row) =>
    row.instrumentId === null
      ? []
      : [{ instrumentId: row.instrumentId, close: row.close, previousClose: row.previousClose }],
  );
}

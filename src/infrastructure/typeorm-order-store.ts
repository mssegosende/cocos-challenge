import type Decimal from 'decimal.js';
import { In, IsNull, Not, type DataSource, type EntityManager } from 'typeorm';
import { InstrumentEntity } from '../data/entities/instrument.entity';
import { MarketDataEntity } from '../data/entities/market-data.entity';
import { OrderEntity } from '../data/entities/order.entity';
import { UserEntity } from '../data/entities/user.entity';
import type { LedgerOrder } from '../domain/balance';
import type { NewOrder, Order, OrderSide, OrderStatus } from '../domain/order';
import type { InstrumentInfo, LatestPrice } from '../domain/portfolio';
import type { InstrumentSummary, LockedOrders, OrderStore } from '../domain/ports/order-store';
import type { PortfolioStore } from '../domain/ports/portfolio-store';

export class TypeOrmOrderStore implements OrderStore, PortfolioStore {
  constructor(private readonly dataSource: DataSource) {}

  userExists(userId: number): Promise<boolean> {
    return this.dataSource.getRepository(UserEntity).existsBy({ id: userId });
  }

  async findInstrument(instrumentId: number): Promise<InstrumentSummary | null> {
    const instrument = await this.dataSource.getRepository(InstrumentEntity).findOneBy({ id: instrumentId });
    return instrument === null ? null : { id: instrument.id, type: instrument.type };
  }

  async findInstruments(instrumentIds: number[]): Promise<InstrumentInfo[]> {
    if (instrumentIds.length === 0) {
      return [];
    }
    const instruments = await this.dataSource.getRepository(InstrumentEntity).findBy({ id: In(instrumentIds) });
    return instruments.map((instrument) => ({ id: instrument.id, ticker: instrument.ticker, name: instrument.name }));
  }

  async findLatestClose(instrumentId: number): Promise<Decimal | null> {
    const [latestPrice] = await this.findLatestPrices([instrumentId]);
    return latestPrice?.close ?? null;
  }

  // One query for every instrument, so a portfolio never runs one query per position.
  async findLatestPrices(instrumentIds: number[]): Promise<LatestPrice[]> {
    if (instrumentIds.length === 0) {
      return [];
    }
    // Rows without a date are skipped: ORDER BY date DESC would put them first.
    // id DESC breaks ties, so the latest price is always the same row even without the optional UNIQUE.
    const rows = await this.dataSource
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
      row.instrumentId === null ? [] : [{ instrumentId: row.instrumentId, close: row.close, previousClose: row.previousClose }],
    );
  }

  listLedgerOrders(userId: number): Promise<LedgerOrder[]> {
    return listLedgerOrders(this.dataSource.manager, userId);
  }

  save(order: NewOrder): Promise<Order> {
    return saveOrder(this.dataSource.manager, order);
  }

  withUserLock<Result>(userId: number, work: (locked: LockedOrders) => Promise<Result>): Promise<Result> {
    return this.dataSource.transaction(async (manager) => {
      // SELECT … FOR UPDATE: a second order from the same user waits here until this one commits.
      await manager.getRepository(UserEntity).findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      return work({
        listLedgerOrders: () => listLedgerOrders(manager, userId),
        save: (order) => saveOrder(manager, order),
      });
    });
  }
}

async function listLedgerOrders(manager: EntityManager, userId: number): Promise<LedgerOrder[]> {
  // The columns are nullable and have no CHECK: rows with a missing value or an unknown side can't be counted.
  // The WHERE guarantees the values, so the casts below are safe.
  const rows = await manager.getRepository(OrderEntity).find({
    where: {
      userId,
      status: In(['FILLED', 'NEW']),
      instrumentId: Not(IsNull()),
      side: In(['BUY', 'SELL', 'CASH_IN', 'CASH_OUT']),
      size: Not(IsNull()),
      price: Not(IsNull()),
    },
  });
  return rows.flatMap((row) =>
    row.instrumentId === null || row.side === null || row.size === null || row.price === null || row.status === null
      ? []
      : [
          {
            instrumentId: row.instrumentId,
            side: row.side as OrderSide,
            size: row.size,
            price: row.price,
            status: row.status as OrderStatus,
          },
        ],
  );
}

async function saveOrder(manager: EntityManager, order: NewOrder): Promise<Order> {
  const saved = await manager.getRepository(OrderEntity).save(manager.create(OrderEntity, order));
  return { ...order, id: saved.id };
}

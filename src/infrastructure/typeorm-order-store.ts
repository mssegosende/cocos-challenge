import Decimal from 'decimal.js';
import { In, IsNull, Not, type DataSource, type EntityManager } from 'typeorm';
import { InstrumentEntity } from '../data/entities/instrument.entity';
import { OrderEntity } from '../data/entities/order.entity';
import { UserEntity } from '../data/entities/user.entity';
import type { LedgerOrder } from '../domain/balance';
import type { NewOrder, Order, OrderSide, OrderStatus, StoredOrder } from '../domain/order';
import type { InstrumentInfo, LatestPrice } from '../domain/portfolio';
import type { InstrumentSummary, LockedOrders, OrderStore } from '../domain/ports/order-store';
import type { PortfolioStore } from '../domain/ports/portfolio-store';
import { findLatestPrices } from './latest-prices';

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

  findLatestPrices(instrumentIds: number[]): Promise<LatestPrice[]> {
    return findLatestPrices(this.dataSource, instrumentIds);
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

  async cancelIfNew(orderId: number, userId: number): Promise<StoredOrder | null> {
    // Postgres locks the row for the UPDATE, so a concurrent call re-checks status = 'NEW' and finds 0 rows.
    const result = await this.dataSource
      .createQueryBuilder()
      .update(OrderEntity)
      .set({ status: 'CANCELLED' })
      .where({ id: orderId, userId, status: 'NEW' })
      .returning('*')
      .execute();
    const [row] = result.raw as OrderRow[];
    return row === undefined ? null : fromOrderRow(row);
  }

  async findUserOrder(orderId: number, userId: number): Promise<StoredOrder | null> {
    const order = await this.dataSource.getRepository(OrderEntity).findOneBy({ id: orderId, userId });
    return order === null ? null : fromOrderEntity(order);
  }
}

// RETURNING skips the entity mapping: column names come as in the table, and NUMERIC as a string.
interface OrderRow {
  id: number;
  instrumentid: number | null;
  side: string | null;
  type: string | null;
  size: number | null;
  price: string | null;
  status: string | null;
  datetime: Date | null;
}

function fromOrderRow(row: OrderRow): StoredOrder {
  return {
    id: row.id,
    instrumentId: row.instrumentid,
    side: row.side,
    type: row.type,
    size: row.size,
    price: row.price === null ? null : new Decimal(row.price),
    status: row.status,
    datetime: row.datetime,
  };
}

function fromOrderEntity(order: OrderEntity): StoredOrder {
  return {
    id: order.id,
    instrumentId: order.instrumentId,
    side: order.side,
    type: order.type,
    size: order.size,
    price: order.price,
    status: order.status,
    datetime: order.datetime,
  };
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

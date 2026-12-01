import Decimal from 'decimal.js';
import { In, IsNull, LessThan, MoreThan, Not, type DataSource, type EntityManager } from 'typeorm';
import { BalanceSnapshotEntity } from '../data/entities/balance-snapshot.entity';
import { IdempotencyKeyEntity } from '../data/entities/idempotency-key.entity';
import { InstrumentEntity } from '../data/entities/instrument.entity';
import { OrderEntity } from '../data/entities/order.entity';
import { PositionSnapshotEntity } from '../data/entities/position-snapshot.entity';
import { UserEntity } from '../data/entities/user.entity';
import { IDEMPOTENCY_KEYS_PRIMARY_KEY } from '../data/migrations/1795737720000-CreateIdempotencyKeys';
import { foldFilled, fullLedger, type FilledTotals, type Ledger, type LedgerOrder } from '../domain/balance';
import { IdempotencyKeyRaceError, IdempotencyUnavailableError, OrderStoreBusyError } from '../domain/errors';
import type { NewOrder, Order, OrderSide, OrderStatus, StoredOrder } from '../domain/order';
import type { InstrumentInfo, LatestPrice } from '../domain/portfolio';
import type { IdempotencyEntry, InstrumentSummary, LockedOrders, OrderStore } from '../domain/ports/order-store';
import type { PortfolioStore } from '../domain/ports/portfolio-store';
import { getErrorCode } from '../shared/get-error-code';
import { balanceSnapshotTablesExist } from './balance-snapshot-table';
import { findLatestPrices } from './latest-prices';

// An order normally waits milliseconds for the user lock: seconds mean something is stuck.
const LOCK_TIMEOUT = '2s';
const STATEMENT_TIMEOUT = '5s';

const UNDEFINED_TABLE = '42P01';
const UNIQUE_VIOLATION = '23505';
const LOCK_NOT_AVAILABLE = '55P03';
const QUERY_CANCELED = '57014';

export interface OrderStoreOptions {
  // Only where the API is the only writer of orders: an order written by anyone else could land below the cutoff
  // and never be counted. Off, the snapshot tables are never read or written, even if they exist.
  balanceSnapshots?: boolean;
}

export class TypeOrmOrderStore implements OrderStore, PortfolioStore {
  private balanceSnapshots: boolean;

  constructor(
    private readonly dataSource: DataSource,
    { balanceSnapshots = false }: OrderStoreOptions = {},
  ) {
    this.balanceSnapshots = balanceSnapshots;
  }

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

  async loadLedger(userId: number): Promise<Ledger> {
    if (!this.balanceSnapshots) {
      return fullLedger(await listLedgerOrders(this.dataSource.manager, userId));
    }
    try {
      // One view of the database for the three reads: one by one, an order committed between reading the snapshot
      // and reading the later orders could be counted twice.
      return await this.dataSource.transaction('REPEATABLE READ', (manager) => loadSnapshotLedger(manager, userId));
    } catch (error) {
      if (await this.snapshotTablesWentMissing(error)) {
        return this.loadLedger(userId);
      }
      throw error;
    }
  }

  async withUserLock<Result>(userId: number, work: (locked: LockedOrders) => Promise<Result>): Promise<Result> {
    const useSnapshots = this.balanceSnapshots;
    try {
      return await this.dataSource.transaction(async (manager) => {
        // SET LOCAL lasts until this transaction ends: other queries keep Postgres's defaults.
        await manager.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
        await manager.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
        // SELECT … FOR UPDATE: a second order from the same user waits here until this one commits.
        await manager.getRepository(UserEntity).findOne({
          where: { id: userId },
          lock: { mode: 'pessimistic_write' },
        });
        let loadedLedger: Ledger | null = null;
        return work({
          loadLedger: async () => {
            loadedLedger = useSnapshots
              ? await loadSnapshotLedger(manager, userId)
              : fullLedger(await listLedgerOrders(manager, userId));
            return loadedLedger;
          },
          save: async (order) => {
            const saved = await saveOrder(manager, order);
            // Same transaction and same lock as the order: the snapshot is never ahead of or behind the orders.
            // An order rejected before reading the balance changes nothing, so the snapshot stays as it is.
            if (useSnapshots && loadedLedger !== null) {
              await advanceSnapshot(manager, userId, loadedLedger, saved);
            }
            return saved;
          },
          findIdempotencyEntry: (key) => this.findIdempotencyEntry(userId, key, manager),
          findOrder: (orderId) => this.findUserOrder(orderId, userId, manager),
          insertIdempotencyEntry: (key, entry) => insertIdempotencyEntry(manager, userId, key, entry),
          replaceExpiredIdempotencyEntry: (key, entry, expiredBefore) =>
            replaceExpiredIdempotencyEntry(manager, userId, key, entry, expiredBefore),
        });
      });
    } catch (error) {
      // The transaction rolled back whole, order and key included, so running it again is safe.
      if (useSnapshots && (await this.snapshotTablesWentMissing(error))) {
        return this.withUserLock(userId, work);
      }
      const code = getErrorCode(error);
      throw code === LOCK_NOT_AVAILABLE || code === QUERY_CANCELED ? new OrderStoreBusyError() : error;
    }
  }

  // Dropped while the API runs (a migration:revert): back to the full history, as with BALANCE_SNAPSHOT off.
  private async snapshotTablesWentMissing(error: unknown): Promise<boolean> {
    if (getErrorCode(error) !== UNDEFINED_TABLE || (await balanceSnapshotTablesExist(this.dataSource))) {
      return false;
    }
    this.balanceSnapshots = false;
    return true;
  }

  async findIdempotencyEntry(
    userId: number,
    key: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<IdempotencyEntry | null> {
    try {
      const entry = await manager.getRepository(IdempotencyKeyEntity).findOneBy({ userId, key });
      return entry === null ? null : fromIdempotencyKeyEntity(entry);
    } catch (error) {
      throw translateIdempotencyError(error);
    }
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

  async findUserOrder(
    orderId: number,
    userId: number,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<StoredOrder | null> {
    const order = await manager.getRepository(OrderEntity).findOneBy({ id: orderId, userId });
    return order === null ? null : fromOrderEntity(order);
  }
}

async function insertIdempotencyEntry(
  manager: EntityManager,
  userId: number,
  key: string,
  entry: IdempotencyEntry,
): Promise<void> {
  try {
    await manager.getRepository(IdempotencyKeyEntity).insert({ userId, key, ...entry });
  } catch (error) {
    throw translateIdempotencyError(error);
  }
}

async function replaceExpiredIdempotencyEntry(
  manager: EntityManager,
  userId: number,
  key: string,
  entry: IdempotencyEntry,
  expiredBefore: Date,
): Promise<void> {
  try {
    // The createdat condition makes a concurrent replacement find 0 rows instead of taking over the key twice.
    const result = await manager
      .createQueryBuilder()
      .update(IdempotencyKeyEntity)
      .set(entry)
      .where({ userId, key, createdAt: LessThan(expiredBefore) })
      .execute();
    if (result.affected === 0) {
      throw new IdempotencyKeyRaceError();
    }
  } catch (error) {
    throw translateIdempotencyError(error);
  }
}

// These queries only touch idempotency_keys, so 42P01 means it was dropped while the API was running.
function translateIdempotencyError(error: unknown): unknown {
  const code = getErrorCode(error);
  if (code === UNDEFINED_TABLE) {
    return new IdempotencyUnavailableError();
  }
  const constraint = typeof error === 'object' && error !== null && 'constraint' in error ? error.constraint : null;
  if (code === UNIQUE_VIOLATION && constraint === IDEMPOTENCY_KEYS_PRIMARY_KEY) {
    return new IdempotencyKeyRaceError();
  }
  return error;
}

function fromIdempotencyKeyEntity(entry: IdempotencyKeyEntity): IdempotencyEntry {
  return {
    requestHash: entry.requestHash,
    orderId: entry.orderId,
    orderStatus: entry.orderStatus,
    reason: entry.reason,
    createdAt: entry.createdAt,
  };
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

async function listLedgerOrders(
  manager: EntityManager,
  userId: number,
  filledAfterOrderId?: number,
): Promise<LedgerOrder[]> {
  // The columns are nullable and have no CHECK: rows with a missing value or an unknown side can't be counted.
  // The WHERE guarantees the values, so the casts below are safe.
  const countable = {
    userId,
    instrumentId: Not(IsNull()),
    side: In(['BUY', 'SELL', 'CASH_IN', 'CASH_OUT']),
    size: Not(IsNull()),
    price: Not(IsNull()),
  };
  const rows = await manager.getRepository(OrderEntity).find({
    where:
      filledAfterOrderId === undefined
        ? { ...countable, status: In(['FILLED', 'NEW']) }
        : // FILLED orders up to the cutoff are in the snapshot. NEW ones are always read whole: a cancel changes them.
          [
            { ...countable, status: 'NEW' },
            { ...countable, status: 'FILLED', id: MoreThan(filledAfterOrderId) },
          ],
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

// Without a snapshot yet, the full history; the first order placed with snapshots on creates it.
async function loadSnapshotLedger(manager: EntityManager, userId: number): Promise<Ledger> {
  const snapshot = await manager.getRepository(BalanceSnapshotEntity).findOneBy({ userId });
  if (snapshot === null) {
    return fullLedger(await listLedgerOrders(manager, userId));
  }
  const positionRows = await manager.getRepository(PositionSnapshotEntity).findBy({ userId });
  const opening: FilledTotals = {
    cash: snapshot.cash,
    positions: new Map(
      positionRows.map((row) => [
        row.instrumentId,
        { quantity: row.quantity, boughtShares: row.boughtShares, boughtValue: row.boughtValue },
      ]),
    ),
  };
  return { opening, orders: await listLedgerOrders(manager, userId, snapshot.cutoffOrderId) };
}

// The new cutoff is the saved order: under the user lock every earlier order of this user is already committed,
// and the ledger read in this transaction holds each FILLED one the snapshot didn't have yet.
async function advanceSnapshot(manager: EntityManager, userId: number, ledger: Ledger, saved: Order): Promise<void> {
  const savedOrders: LedgerOrder[] =
    saved.size === null || saved.price === null
      ? []
      : [
          {
            instrumentId: saved.instrumentId,
            side: saved.side,
            size: saved.size,
            price: saved.price,
            status: saved.status,
          },
        ];
  const newOrders = [...ledger.orders, ...savedOrders];
  const totals = foldFilled(ledger.opening, newOrders);

  await manager
    .getRepository(BalanceSnapshotEntity)
    .upsert({ userId, cutoffOrderId: saved.id, cash: totals.cash, updatedAt: new Date() }, ['userId']);

  const touchedInstrumentIds = new Set(
    newOrders
      .filter((order) => order.status === 'FILLED' && (order.side === 'BUY' || order.side === 'SELL'))
      .map((order) => order.instrumentId),
  );
  const positionRows = [...touchedInstrumentIds].flatMap((instrumentId) => {
    const position = totals.positions.get(instrumentId);
    return position === undefined ? [] : [{ userId, instrumentId, ...position }];
  });
  if (positionRows.length > 0) {
    await manager.getRepository(PositionSnapshotEntity).upsert(positionRows, ['userId', 'instrumentId']);
  }
}

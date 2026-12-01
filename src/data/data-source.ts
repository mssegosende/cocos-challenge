import { defaults, types } from 'pg';
import { DataSource } from 'typeorm';
import { envs } from '../config/envs';
import { BalanceSnapshotEntity } from './entities/balance-snapshot.entity';
import { IdempotencyKeyEntity } from './entities/idempotency-key.entity';
import { InstrumentEntity } from './entities/instrument.entity';
import { MarketDataEntity } from './entities/market-data.entity';
import { OrderEntity } from './entities/order.entity';
import { PositionSnapshotEntity } from './entities/position-snapshot.entity';
import { UserEntity } from './entities/user.entity';

// orders.datetime is TIMESTAMP without time zone: write and read it as UTC,
// so the stored time doesn't depend on the time zone of the machine running Node.
defaults.parseInputDatesAsUTC = true;
types.setTypeParser(types.builtins.TIMESTAMP, (value) => new Date(`${value.replace(' ', 'T')}Z`));

export const dataSource = new DataSource({
  type: 'postgres',
  url: envs.DATABASE_URL,
  entities: [
    UserEntity,
    InstrumentEntity,
    MarketDataEntity,
    OrderEntity,
    IdempotencyKeyEntity,
    BalanceSnapshotEntity,
    PositionSnapshotEntity,
  ],
  // The schema is provided as-is: TypeORM never alters it.
  synchronize: false,
  // Without a timeout, pg waits forever for an unreachable host.
  connectTimeoutMS: 5000,
});

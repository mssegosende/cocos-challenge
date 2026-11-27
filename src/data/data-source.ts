import { DataSource } from 'typeorm';
import { envs } from '../config/envs';

export const dataSource = new DataSource({
  type: 'postgres',
  url: envs.DATABASE_URL,
  // The schema is provided as-is: TypeORM never alters it.
  synchronize: false,
  // Without a timeout, pg waits forever for an unreachable host.
  connectTimeoutMS: 5000,
});

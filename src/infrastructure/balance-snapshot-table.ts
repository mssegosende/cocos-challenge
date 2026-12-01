import type { DataSource } from 'typeorm';

export async function balanceSnapshotTablesExist(dataSource: DataSource): Promise<boolean> {
  const [{ found }] = await dataSource.query<{ found: boolean }[]>(
    "SELECT to_regclass('balance_snapshots') IS NOT NULL AND to_regclass('position_snapshots') IS NOT NULL AS found",
  );
  return found;
}

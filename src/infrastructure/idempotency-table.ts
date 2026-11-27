import type { DataSource } from 'typeorm';

export async function idempotencyTableExists(dataSource: DataSource): Promise<boolean> {
  const [{ found }] = await dataSource.query("SELECT to_regclass('idempotency_keys') IS NOT NULL AS found");
  return found;
}

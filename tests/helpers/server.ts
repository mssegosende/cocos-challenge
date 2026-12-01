import type { DataSource } from 'typeorm';
import { createServer, type ServerOptions } from '../../src/presentation/server';

// BALANCE_SNAPSHOT=enabled runs the API suites again with the snapshot on (CI's second pass), so the snapshot path
// has to pass the same tests as the full history. Unset, it's off, as in the API by default.
export const balanceSnapshotsInTests = process.env.BALANCE_SNAPSHOT === 'enabled';

export function createApiServer(dataSource: DataSource, options: ServerOptions) {
  return createServer(dataSource, { balanceSnapshots: balanceSnapshotsInTests, ...options });
}

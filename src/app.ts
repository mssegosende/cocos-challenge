import { envs } from './config/envs';
import { dataSource } from './data/data-source';
import { createServer } from './presentation/server';

function getErrorCode(error: unknown): string {
  if (error instanceof Error && 'code' in error) {
    return String(error.code);
  }
  return 'UNKNOWN';
}

async function main(): Promise<void> {
  try {
    await dataSource.initialize();
  } catch (error) {
    // Only the code: the message can include the database host.
    console.error(`Database connection failed (${getErrorCode(error)})`);
    process.exit(1);
  }

  const server = createServer(dataSource);
  server.listen(envs.PORT, () => {
    console.log(`API listening on port ${envs.PORT}`);
  });
}

void main();

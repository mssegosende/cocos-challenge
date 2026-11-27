import { envs } from './config/envs';
import { dataSource } from './data/data-source';
import { createServer } from './presentation/server';
import { getErrorCode } from './shared/get-error-code';

async function main(): Promise<void> {
  try {
    await dataSource.initialize();
  } catch (error) {
    console.error(`Database connection failed (${getErrorCode(error)})`);
    process.exit(1);
  }

  const server = createServer(dataSource);
  server.listen(envs.PORT, () => {
    console.log(`API listening on port ${envs.PORT}`);
  });
}

void main();

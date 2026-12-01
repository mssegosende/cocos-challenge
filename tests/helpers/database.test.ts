import type { DataSource } from 'typeorm';
import { resetDatabase } from './database';

function fakeDataSource(url: string) {
  const query = jest.fn();
  return { dataSource: { options: { url }, query } as unknown as DataSource, query };
}

describe('resetDatabase: only the local test database', () => {
  it.each([
    // .invalid is reserved and never resolves (RFC 6761).
    ['a non-local host named like the test database', 'postgresql://user:pass@db.invalid:5433/cocos_test'],
    ['localhost overridden by ?host=', 'postgresql://user:pass@localhost:5433/cocos_test?host=db.invalid'],
    ['localhost overridden by ?hostaddr=', 'postgresql://user:pass@localhost:5433/cocos_test?hostaddr=192.0.2.10'],
  ])('refuses %s before running any query', async (_case, url) => {
    const { dataSource, query } = fakeDataSource(url);

    await expect(resetDatabase(dataSource)).rejects.toThrow('not on localhost');
    expect(query).not.toHaveBeenCalled();
  });
});

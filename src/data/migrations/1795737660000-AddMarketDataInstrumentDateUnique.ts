import type { MigrationInterface, QueryRunner } from 'typeorm';

export const MARKETDATA_INSTRUMENT_DATE_UNIQUE = 'marketdata_instrumentid_date_key';

export const DUPLICATE_PAIRS_QUERY =
  'SELECT instrumentid, date, count(*) FROM marketdata GROUP BY 1, 2 HAVING count(*) > 1';

export class DuplicateMarketDataError extends Error {
  readonly code = 'DUPLICATE_MARKET_DATA';

  constructor(readonly duplicatedPairs: number) {
    super(
      `marketdata has ${duplicatedPairs} duplicated (instrumentid, date) pair(s): remove them before adding the UNIQUE`,
    );
    this.name = 'DuplicateMarketDataError';
  }
}

// One price per instrument and day, so "the latest close" is never ambiguous.
export class AddMarketDataInstrumentDateUnique1795737660000 implements MigrationInterface {
  name = 'AddMarketDataInstrumentDateUnique1795737660000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // With a duplicate, ALTER TABLE would fail with a generic error: check first and say why.
    const duplicates = (await queryRunner.query(DUPLICATE_PAIRS_QUERY)) as unknown[];
    if (duplicates.length > 0) {
      throw new DuplicateMarketDataError(duplicates.length);
    }

    // Postgres has no ADD CONSTRAINT IF NOT EXISTS.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = '${MARKETDATA_INSTRUMENT_DATE_UNIQUE}' AND conrelid = 'marketdata'::regclass
        ) THEN
          ALTER TABLE marketdata ADD CONSTRAINT ${MARKETDATA_INSTRUMENT_DATE_UNIQUE} UNIQUE (instrumentid, date);
        END IF;
      END $$`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE marketdata DROP CONSTRAINT IF EXISTS ${MARKETDATA_INSTRUMENT_DATE_UNIQUE}`);
  }
}

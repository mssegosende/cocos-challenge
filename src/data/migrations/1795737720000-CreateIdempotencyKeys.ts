import type { MigrationInterface, QueryRunner } from 'typeorm';

export const IDEMPOTENCY_KEYS_PRIMARY_KEY = 'idempotency_keys_pkey';

// Required to place orders: a retried POST /orders must not spend twice.
export class CreateIdempotencyKeys1795737720000 implements MigrationInterface {
  name = 'CreateIdempotencyKeys1795737720000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS idempotency_keys (
        userid INT NOT NULL REFERENCES users(id),
        key VARCHAR(255) NOT NULL,
        requesthash CHAR(64) NOT NULL,
        orderid INT NOT NULL REFERENCES orders(id),
        orderstatus VARCHAR(20) NOT NULL,
        reason VARCHAR(20),
        createdat TIMESTAMP NOT NULL,
        CONSTRAINT ${IDEMPOTENCY_KEYS_PRIMARY_KEY} PRIMARY KEY (userid, key)
      )`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS idempotency_keys');
  }
}

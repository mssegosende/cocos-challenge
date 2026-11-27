import type { MigrationInterface, QueryRunner } from 'typeorm';

export const ORDERS_USERID_STATUS_INDEX = 'orders_userid_status_idx';

export class AddOrdersUserIdStatusIndex1795737600000 implements MigrationInterface {
  name = 'AddOrdersUserIdStatusIndex1795737600000';

  // The balance reads a user's FILLED and NEW orders on every order. Without CONCURRENTLY the build
  // blocks writes, but CONCURRENTLY can't run inside the migration's transaction, and the table is tiny.
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS ${ORDERS_USERID_STATUS_INDEX} ON orders (userid, status)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS ${ORDERS_USERID_STATUS_INDEX}`);
  }
}

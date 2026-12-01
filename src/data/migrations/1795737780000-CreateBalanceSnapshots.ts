import type { MigrationInterface, QueryRunner } from 'typeorm';

// Optional: the API only uses these tables with BALANCE_SNAPSHOT=enabled; without them it reads the full history.
export class CreateBalanceSnapshots1795737780000 implements MigrationInterface {
  name = 'CreateBalanceSnapshots1795737780000';

  // NUMERIC without precision: a sum of many NUMERIC(10,2) prices times sizes can outgrow (10,2).
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS balance_snapshots (
        userid INT PRIMARY KEY REFERENCES users(id),
        cutofforderid INT NOT NULL REFERENCES orders(id),
        cash NUMERIC NOT NULL,
        updatedat TIMESTAMP NOT NULL
      )`);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS position_snapshots (
        userid INT NOT NULL REFERENCES balance_snapshots(userid) ON DELETE CASCADE,
        instrumentid INT NOT NULL REFERENCES instruments(id),
        quantity INT NOT NULL,
        boughtshares INT NOT NULL,
        boughtvalue NUMERIC NOT NULL,
        PRIMARY KEY (userid, instrumentid)
      )`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS position_snapshots');
    await queryRunner.query('DROP TABLE IF EXISTS balance_snapshots');
  }
}

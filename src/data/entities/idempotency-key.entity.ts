import { Column, Entity, PrimaryColumn } from 'typeorm';

// Created by migration 1795737720000, not part of the provided schema.
@Entity({ name: 'idempotency_keys' })
export class IdempotencyKeyEntity {
  @PrimaryColumn({ type: 'int', name: 'userid' })
  userId!: number;

  @PrimaryColumn({ type: 'varchar', name: 'key', length: 255 })
  key!: string;

  @Column({ type: 'char', name: 'requesthash', length: 64 })
  requestHash!: string;

  @Column({ type: 'int', name: 'orderid' })
  orderId!: number;

  @Column({ type: 'varchar', name: 'orderstatus', length: 20 })
  orderStatus!: string;

  @Column({ type: 'varchar', name: 'reason', length: 20, nullable: true })
  reason!: string | null;

  @Column({ type: 'timestamp', name: 'createdat' })
  createdAt!: Date;
}

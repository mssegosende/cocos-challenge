import type Decimal from 'decimal.js';
import { Column, Entity, PrimaryColumn } from 'typeorm';
import { decimalTransformer } from '../transformers/decimal.transformer';

@Entity({ name: 'balance_snapshots' })
export class BalanceSnapshotEntity {
  @PrimaryColumn({ type: 'int', name: 'userid' })
  userId!: number;

  @Column({ type: 'int', name: 'cutofforderid' })
  cutoffOrderId!: number;

  @Column({ type: 'numeric', name: 'cash', transformer: decimalTransformer })
  cash!: Decimal;

  @Column({ type: 'timestamp', name: 'updatedat' })
  updatedAt!: Date;
}

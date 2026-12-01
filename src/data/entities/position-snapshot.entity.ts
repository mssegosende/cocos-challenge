import type Decimal from 'decimal.js';
import { Column, Entity, PrimaryColumn } from 'typeorm';
import { decimalTransformer } from '../transformers/decimal.transformer';

@Entity({ name: 'position_snapshots' })
export class PositionSnapshotEntity {
  @PrimaryColumn({ type: 'int', name: 'userid' })
  userId!: number;

  @PrimaryColumn({ type: 'int', name: 'instrumentid' })
  instrumentId!: number;

  @Column({ type: 'int', name: 'quantity' })
  quantity!: number;

  @Column({ type: 'int', name: 'boughtshares' })
  boughtShares!: number;

  @Column({ type: 'numeric', name: 'boughtvalue', transformer: decimalTransformer })
  boughtValue!: Decimal;
}

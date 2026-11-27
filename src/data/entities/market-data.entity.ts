import type Decimal from 'decimal.js';
import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { decimalTransformer } from '../transformers/decimal.transformer';

// The provided table has no NOT NULL, so every column is nullable here too.
@Entity({ name: 'marketdata' })
export class MarketDataEntity {
  @PrimaryGeneratedColumn({ type: 'int', name: 'id' })
  id!: number;

  @Column({ type: 'int', name: 'instrumentid', nullable: true })
  instrumentId!: number | null;

  @Column({ type: 'numeric', name: 'high', precision: 10, scale: 2, nullable: true, transformer: decimalTransformer })
  high!: Decimal | null;

  @Column({ type: 'numeric', name: 'low', precision: 10, scale: 2, nullable: true, transformer: decimalTransformer })
  low!: Decimal | null;

  @Column({ type: 'numeric', name: 'open', precision: 10, scale: 2, nullable: true, transformer: decimalTransformer })
  open!: Decimal | null;

  @Column({ type: 'numeric', name: 'close', precision: 10, scale: 2, nullable: true, transformer: decimalTransformer })
  close!: Decimal | null;

  @Column({
    type: 'numeric',
    name: 'previousclose',
    precision: 10,
    scale: 2,
    nullable: true,
    transformer: decimalTransformer,
  })
  previousClose!: Decimal | null;

  // The brief says datetime, but the column is date (a DATE); TypeORM returns it as 'YYYY-MM-DD'.
  @Column({ type: 'date', name: 'date', nullable: true })
  date!: string | null;
}

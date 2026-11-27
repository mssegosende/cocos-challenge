import type Decimal from 'decimal.js';
import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { decimalTransformer } from '../transformers/decimal.transformer';

// The provided table has no NOT NULL, so every column is nullable here too.
@Entity({ name: 'orders' })
export class OrderEntity {
  @PrimaryGeneratedColumn({ type: 'int', name: 'id' })
  id!: number;

  @Column({ type: 'int', name: 'instrumentid', nullable: true })
  instrumentId!: number | null;

  @Column({ type: 'int', name: 'userid', nullable: true })
  userId!: number | null;

  @Column({ type: 'int', name: 'size', nullable: true })
  size!: number | null;

  @Column({ type: 'numeric', name: 'price', precision: 10, scale: 2, nullable: true, transformer: decimalTransformer })
  price!: Decimal | null;

  @Column({ type: 'varchar', name: 'type', length: 10, nullable: true })
  type!: string | null;

  @Column({ type: 'varchar', name: 'side', length: 10, nullable: true })
  side!: string | null;

  @Column({ type: 'varchar', name: 'status', length: 20, nullable: true })
  status!: string | null;

  // Stored without time zone; data-source.ts makes pg read and write it as UTC.
  @Column({ type: 'timestamp', name: 'datetime', nullable: true })
  datetime!: Date | null;
}

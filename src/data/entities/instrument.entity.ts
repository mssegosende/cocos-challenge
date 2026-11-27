import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

// The provided table has no NOT NULL, so every column is nullable here too.
@Entity({ name: 'instruments' })
export class InstrumentEntity {
  @PrimaryGeneratedColumn({ type: 'int', name: 'id' })
  id!: number;

  @Column({ type: 'varchar', name: 'ticker', length: 10, nullable: true })
  ticker!: string | null;

  @Column({ type: 'varchar', name: 'name', length: 255, nullable: true })
  name!: string | null;

  @Column({ type: 'varchar', name: 'type', length: 10, nullable: true })
  type!: string | null;
}

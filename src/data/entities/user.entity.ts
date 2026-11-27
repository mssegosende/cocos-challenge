import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

// The provided table has no NOT NULL, so every column is nullable here too.
@Entity({ name: 'users' })
export class UserEntity {
  @PrimaryGeneratedColumn({ type: 'int', name: 'id' })
  id!: number;

  @Column({ type: 'varchar', name: 'email', length: 255, nullable: true })
  email!: string | null;

  @Column({ type: 'varchar', name: 'accountnumber', length: 20, nullable: true })
  accountNumber!: string | null;
}

import { Column, CreateDateColumn, Entity, JoinColumn, OneToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Sale } from './sale.entity';

export enum PaymentStatus {
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
}

@Entity('payments')
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'sale_id', type: 'uuid', unique: true })
  saleId!: string;

  @OneToOne(() => Sale, (sale) => sale.payment, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sale_id' })
  sale!: Sale;

  @Column({ length: 50 })
  provider!: string;

  @Column({ type: 'enum', enum: PaymentStatus })
  status!: PaymentStatus;

  @Column({ length: 100 })
  reference!: string;

  @Column({ type: 'int' })
  amount!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, OneToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { Merchant } from './merchant.entity';
import { Payment } from './payment.entity';
import { SaleItem } from './sale-item.entity';
import { Store } from './store.entity';
import { User } from './user.entity';

export enum SaleStatus {
  PAID = 'PAID',
  FAILED = 'FAILED',
}

@Entity('sales')
@Unique(['storeId', 'idempotencyKey'])
@Index(['storeId', 'createdAt'])
export class Sale {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'merchant_id', type: 'uuid' })
  merchantId!: string;

  @ManyToOne(() => Merchant, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'merchant_id' })
  merchant!: Merchant;

  @Column({ name: 'store_id', type: 'uuid' })
  storeId!: string;

  @ManyToOne(() => Store, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'store_id' })
  store!: Store;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id' })
  user!: User;

  @Column({ name: 'total_amount', type: 'int' })
  totalAmount!: number;

  @Column({ type: 'enum', enum: SaleStatus })
  status!: SaleStatus;

  @Column({ name: 'idempotency_key', length: 100 })
  idempotencyKey!: string;

  @Column({ name: 'request_hash', length: 64 })
  requestHash!: string;

  @OneToMany(() => SaleItem, (item) => item.sale)
  items!: SaleItem[];

  @OneToOne(() => Payment, (payment) => payment.sale)
  payment!: Payment;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
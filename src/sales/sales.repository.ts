import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { Inventory } from '../database/entities/inventory.entity';
import { Payment } from '../database/entities/payment.entity';
import { Product } from '../database/entities/product.entity';
import { SaleItem } from '../database/entities/sale-item.entity';
import { Sale } from '../database/entities/sale.entity';

const SALE_RELATIONS = { items: true, payment: true } as const;

@Injectable()
export class SalesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  get manager(): EntityManager {
    return this.ds.manager;
  }

  transaction<T>(work: (m: EntityManager) => Promise<T>): Promise<T> {
    return this.ds.transaction(work);
  }

  // Transaction-scoped advisory lock: same store + same key => requests run one at a time.
  // Released automatically on commit or rollback.
  async lockIdempotencyKey(m: EntityManager, storeId: string, key: string) {
    await m.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${storeId}:${key}`]);
  }

  findByKey(m: EntityManager, storeId: string, key: string) {
    return m.findOne(Sale, {
      where: { storeId, idempotencyKey: key },
      relations: SALE_RELATIONS,
    });
  }

  findProducts(m: EntityManager, merchantId: string, ids: string[]) {
    return m.find(Product, { where: { id: In(ids), merchantId } });
  }

  // SELECT ... FOR UPDATE, always in the same order to avoid deadlocks
  lockInventory(m: EntityManager, storeId: string, productIds: string[]) {
    return m
      .getRepository(Inventory)
      .createQueryBuilder('inv')
      .setLock('pessimistic_write')
      .where('inv.storeId = :storeId', { storeId })
      .andWhere('inv.productId IN (:...productIds)', { productIds })
      .orderBy('inv.productId', 'ASC')
      .getMany();
  }

  // UPDATE inventory SET quantity = quantity - n (the CHECK constraint is the last safety net)
  decrementStock(m: EntityManager, storeId: string, productId: string, qty: number) {
    return m.decrement(Inventory, { storeId, productId }, 'quantity', qty);
  }

  async insertSale(
    m: EntityManager,
    data: { sale: Partial<Sale>; items: Partial<SaleItem>[]; payment: Partial<Payment> },
  ): Promise<Sale> {
    const sale = await m.save(m.create(Sale, data.sale));
    sale.items = await m.save(data.items.map((i) => m.create(SaleItem, { ...i, saleId: sale.id })));
    sale.payment = await m.save(m.create(Payment, { ...data.payment, saleId: sale.id }));
    return sale;
  }

  findOneScoped(merchantId: string, id: string, storeId?: string) {
    return this.ds.getRepository(Sale).findOne({
      where: { id, merchantId, ...(storeId ? { storeId } : {}) },
      relations: SALE_RELATIONS,
    });
  }

  list(merchantId: string, storeId: string | undefined, page: number, limit: number) {
    return this.ds.getRepository(Sale).findAndCount({
      where: { merchantId, ...(storeId ? { storeId } : {}) },
      relations: SALE_RELATIONS,
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
  }
}
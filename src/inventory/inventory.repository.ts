import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Inventory } from '../database/entities/inventory.entity';

@Injectable()
export class InventoryRepository {
  constructor(@InjectRepository(Inventory) private readonly repo: Repository<Inventory>) {}

  findByStore(storeId: string) {
    return this.repo.find({
      where: { storeId },
      relations: { product: true },
      order: { product: { name: 'ASC' } },
    });
  }

  findOne(storeId: string, productId: string) {
    return this.repo.findOne({ where: { storeId, productId } });
  }

  // Insert, or overwrite quantity if the row exists (relies on UNIQUE(store_id, product_id))
  async upsertQuantity(storeId: string, productId: string, quantity: number) {
    await this.repo.upsert({ storeId, productId, quantity }, ['storeId', 'productId']);
    return this.findOne(storeId, productId);
  }

  // Atomic delta: the database does the arithmetic, so two concurrent adjustments both apply.
  // The WHERE clause stops it from going below zero; the CHECK constraint is the second net.
  async adjust(storeId: string, productId: string, delta: number): Promise<boolean> {
    const result = await this.repo
      .createQueryBuilder()
      .update(Inventory)
      .set({ quantity: () => `quantity + ${Number(delta)}` })
      .where('store_id = :storeId AND product_id = :productId AND quantity + :delta >= 0', {
        storeId,
        productId,
        delta,
      })
      .execute();
    return (result.affected ?? 0) > 0;
  }
}
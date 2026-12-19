import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.interface';
import { TenantAccessService } from '../common/tenant-access.service';
import { ProductsRepository } from '../products/products.repository';
import { InventoryRepository } from './inventory.repository';

@Injectable()
export class InventoryService {
  constructor(
    private readonly repo: InventoryRepository,
    private readonly products: ProductsRepository,
    private readonly tenant: TenantAccessService,
  ) {}

  async list(user: AuthUser, storeIdParam: string) {
    const storeId = await this.tenant.resolveStoreId(user, storeIdParam);
    return this.repo.findByStore(storeId);
  }

  async set(user: AuthUser, storeIdParam: string, productId: string, quantity: number) {
    const storeId = await this.tenant.resolveStoreId(user, storeIdParam);
    await this.assertProductBelongsToMerchant(user, productId);
    return this.repo.upsertQuantity(storeId, productId, quantity);
  }

  async adjust(user: AuthUser, storeIdParam: string, productId: string, delta: number) {
    const storeId = await this.tenant.resolveStoreId(user, storeIdParam);
    await this.assertProductBelongsToMerchant(user, productId);

    const existing = await this.repo.findOne(storeId, productId);
    if (!existing) throw new NotFoundException('No inventory record for this product in this store');

    const ok = await this.repo.adjust(storeId, productId, delta);
    if (!ok) throw new ConflictException('Adjustment would make stock negative');
    return this.repo.findOne(storeId, productId);
  }

  private async assertProductBelongsToMerchant(user: AuthUser, productId: string) {
    const product = await this.products.findOneByMerchant(user.merchantId, productId);
    if (!product) throw new NotFoundException('Product not found');
  }
}
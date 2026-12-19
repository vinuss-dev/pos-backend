import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthUser } from '../auth/auth-user.interface';
import { Role } from '../database/entities/user.entity';
import { Store } from '../database/entities/store.entity';

@Injectable()
export class TenantAccessService {
  constructor(@InjectRepository(Store) private readonly stores: Repository<Store>) {}

  /**
   * Returns a storeId the user is allowed to use, or throws 404.
   * 404 (not 403) so we never reveal that another tenant's store exists.
   */
  async resolveStoreId(user: AuthUser, requestedStoreId?: string): Promise<string> {
    if (user.role === Role.STORE_USER) {
      // A store user can only ever act on their own store
      if (requestedStoreId && requestedStoreId !== user.storeId) {
        throw new NotFoundException('Store not found');
      }
      return user.storeId as string;
    }

    // MERCHANT_ADMIN: must name a store, and it must belong to their merchant
    if (!requestedStoreId) throw new NotFoundException('Store not found');
    const store = await this.stores.findOne({
      where: { id: requestedStoreId, merchantId: user.merchantId },
    });
    if (!store) throw new NotFoundException('Store not found');
    return store.id;
  }
}
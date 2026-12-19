import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Product } from '../database/entities/product.entity';

@Injectable()
export class ProductsRepository {
  constructor(@InjectRepository(Product) private readonly repo: Repository<Product>) {}

  findAllByMerchant(merchantId: string) {
    return this.repo.find({ where: { merchantId }, order: { name: 'ASC' } });
  }

  // Tenant scoping is part of the query itself: a wrong-tenant id simply finds nothing
  findOneByMerchant(merchantId: string, id: string) {
    return this.repo.findOne({ where: { id, merchantId } });
  }

  create(data: Partial<Product>) {
    return this.repo.save(this.repo.create(data));
  }

  save(product: Product) {
    return this.repo.save(product);
  }
}
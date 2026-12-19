import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.interface';
import { Product } from '../database/entities/product.entity';
import { RedisService } from '../redis/redis.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductsRepository } from './products.repository';

const CACHE_TTL_SECONDS = 60;

@Injectable()
export class ProductsService {
  constructor(
    private readonly repo: ProductsRepository,
    private readonly redis: RedisService,
  ) {}

  private listKey(merchantId: string) {
    return `products:${merchantId}:list`;
  }
  private itemKey(merchantId: string, id: string) {
    return `products:${merchantId}:item:${id}`;
  }

  async list(user: AuthUser): Promise<Product[]> {
    const key = this.listKey(user.merchantId);
    const cached = await this.redis.getJson<Product[]>(key);
    if (cached) return cached;

    const products = await this.repo.findAllByMerchant(user.merchantId);
    await this.redis.setJson(key, products, CACHE_TTL_SECONDS);
    return products;
  }

  async get(user: AuthUser, id: string): Promise<Product> {
    const key = this.itemKey(user.merchantId, id);
    const cached = await this.redis.getJson<Product>(key);
    if (cached) return cached;

    const product = await this.repo.findOneByMerchant(user.merchantId, id);
    if (!product) throw new NotFoundException('Product not found');

    await this.redis.setJson(key, product, CACHE_TTL_SECONDS);
    return product;
  }

  async create(user: AuthUser, dto: CreateProductDto): Promise<Product> {
    try {
      const product = await this.repo.create({
        merchantId: user.merchantId, // from the token, never from the body
        sku: dto.sku,
        name: dto.name,
        price: dto.price,
      });
      await this.redis.del(this.listKey(user.merchantId));
      return product;
    } catch (err) {
      if (this.isUniqueViolation(err)) {
        throw new ConflictException(`SKU "${dto.sku}" already exists`);
      }
      throw err;
    }
  }

  async update(user: AuthUser, id: string, dto: UpdateProductDto): Promise<Product> {
    const product = await this.repo.findOneByMerchant(user.merchantId, id);
    if (!product) throw new NotFoundException('Product not found');

    if (dto.name !== undefined) product.name = dto.name;
    if (dto.price !== undefined) product.price = dto.price;
    if (dto.isActive !== undefined) product.isActive = dto.isActive;

    const saved = await this.repo.save(product);
    await this.invalidate(user.merchantId, id);
    return saved;
  }

  // Soft delete: sales history keeps pointing at the product
  async remove(user: AuthUser, id: string): Promise<void> {
    const product = await this.repo.findOneByMerchant(user.merchantId, id);
    if (!product) throw new NotFoundException('Product not found');

    product.isActive = false;
    await this.repo.save(product);
    await this.invalidate(user.merchantId, id);
  }

  private invalidate(merchantId: string, id: string) {
    return this.redis.del(this.listKey(merchantId), this.itemKey(merchantId, id));
  }

  private isUniqueViolation(err: any): boolean {
    return (err?.driverError?.code ?? err?.code) === '23505';
  }
}
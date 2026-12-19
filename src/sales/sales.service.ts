import {
  ConflictException, HttpException, HttpStatus, Inject, Injectable,
  NotFoundException, UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { EntityManager } from 'typeorm';
import type { AuthUser } from '../auth/auth-user.interface';
import { TenantAccessService } from '../common/tenant-access.service';
import { PaymentStatus } from '../database/entities/payment.entity';
import { Sale, SaleStatus } from '../database/entities/sale.entity';
import { Role } from '../database/entities/user.entity';
import { PAYMENT_PROVIDER, PaymentOutcome } from '../payments/payment-provider.interface';
import type { PaymentProvider } from '../payments/payment-provider.interface';
import { CreateSaleDto } from './dto/create-sale.dto';
import { ListSalesQueryDto } from './dto/list-sales-query.dto';
import { SalesRepository } from './sales.repository';

type Line = { productId: string; quantity: number };
type TxResult = { sale: Sale; replayed: boolean };

@Injectable()
export class SalesService {
  constructor(
    private readonly repo: SalesRepository,
    private readonly tenant: TenantAccessService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  async create(user: AuthUser, key: string, dto: CreateSaleDto) {
    const storeId = user.storeId as string; // STORE_USER always has one (DB CHECK)
    const items = this.normalize(dto.items);
    const requestHash = this.hash(items, dto.simulatePayment);

    let result: TxResult;
    try {
      result = await this.repo.transaction((m) =>
        this.createInTransaction(m, user, storeId, key, items, requestHash, dto.simulatePayment),
      );
    } catch (err) {
      // Backstop: if the UNIQUE(store_id, idempotency_key) constraint ever fires, return the winner
      if ((err as any)?.driverError?.code === '23505') {
        const existing = await this.repo.findByKey(this.repo.manager, storeId, key);
        if (existing) {
          result = this.replay(existing, requestHash);
          return this.respond(result);
        }
      }
      throw err;
    }
    return this.respond(result);
  }

  async list(user: AuthUser, q: ListSalesQueryDto) {
    const needsStore = user.role === Role.STORE_USER || !!q.storeId;
    const storeId = needsStore ? await this.tenant.resolveStoreId(user, q.storeId) : undefined;

    const [rows, total] = await this.repo.list(user.merchantId, storeId, q.page, q.limit);
    return { data: rows.map((s) => this.toView(s)), page: q.page, limit: q.limit, total };
  }

  async get(user: AuthUser, id: string) {
    const storeScope = user.role === Role.STORE_USER ? (user.storeId as string) : undefined;
    const sale = await this.repo.findOneScoped(user.merchantId, id, storeScope);
    if (!sale) throw new NotFoundException('Sale not found');
    return this.toView(sale);
  }

  // ---------------------------------------------------------------- core transaction

  private async createInTransaction(
    m: EntityManager,
    user: AuthUser,
    storeId: string,
    key: string,
    items: Line[],
    requestHash: string,
    simulate?: PaymentOutcome,
  ): Promise<TxResult> {
    // 1. Serialize requests that share this idempotency key
    await this.repo.lockIdempotencyKey(m, storeId, key);

    // 2. Already processed? Return the original result
    const existing = await this.repo.findByKey(m, storeId, key);
    if (existing) return this.replay(existing, requestHash);

    // 3. Products from the DB (merchant-scoped), server-side prices
    const ids = items.map((i) => i.productId);
    const products = await this.repo.findProducts(m, user.merchantId, ids);
    if (products.length !== ids.length) throw new NotFoundException('One or more products were not found');
    const inactive = products.find((p) => !p.isActive);
    if (inactive) throw new UnprocessableEntityException(`Product ${inactive.sku} is not active`);
    const byId = new Map(products.map((p) => [p.id, p]));

    // 4. Lock inventory rows (FOR UPDATE). Concurrent sales of the same product wait here.
    const stock = await this.repo.lockInventory(m, storeId, ids);
    const stockById = new Map(stock.map((s) => [s.productId, s.quantity]));

    // 5. Check stock
    const shortages = items
      .filter((i) => (stockById.get(i.productId) ?? 0) < i.quantity)
      .map((i) => ({
        productId: i.productId,
        sku: byId.get(i.productId)!.sku,
        requested: i.quantity,
        available: stockById.get(i.productId) ?? 0,
      }));
    if (shortages.length > 0) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: 'Insufficient inventory',
        shortages,
      });
    }

    // 6. Total calculated on the server from DB prices
    const lines = items.map((i) => {
      const unitPrice = byId.get(i.productId)!.price;
      return { productId: i.productId, quantity: i.quantity, unitPrice, lineTotal: unitPrice * i.quantity };
    });
    const totalAmount = lines.reduce((sum, l) => sum + l.lineTotal, 0);

    // 7. Payment, through the interface (this layer never knows it is a mock)
    const charge = await this.payments.charge({
      amount: totalAmount,
      reference: `${storeId}:${key}`,
      simulate,
    });
    const paid = charge.status === PaymentOutcome.SUCCESS;

    // 8. Persist. Stock only moves when payment succeeded.
    if (paid) {
      for (const l of lines) await this.repo.decrementStock(m, storeId, l.productId, l.quantity);
    }

    const sale = await this.repo.insertSale(m, {
      sale: {
        merchantId: user.merchantId,
        storeId,
        userId: user.userId,
        totalAmount,
        status: paid ? SaleStatus.PAID : SaleStatus.FAILED,
        idempotencyKey: key,
        requestHash,
      },
      items: lines,
      payment: {
        provider: this.payments.name,
        status: paid ? PaymentStatus.SUCCESS : PaymentStatus.FAILED,
        reference: charge.providerReference,
        amount: totalAmount,
      },
    });

    return { sale, replayed: false }; // 9. commit happens when this function returns
  }

  // ---------------------------------------------------------------- helpers

  private replay(existing: Sale, requestHash: string): TxResult {
    if (existing.requestHash !== requestHash) {
      throw new UnprocessableEntityException('Idempotency-Key was already used with a different request');
    }
    return { sale: existing, replayed: true };
  }

  // Thrown AFTER the transaction commits, so the FAILED sale is saved
  private respond({ sale, replayed }: TxResult) {
    const view = this.toView(sale);
    if (sale.status === SaleStatus.FAILED) {
      throw new HttpException(
        { statusCode: 402, error: 'Payment Required', message: 'Payment failed', sale: view },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return { sale: view, replayed };
  }

  // Merge duplicate lines, lowercase ids, sort: same basket => same hash
  private normalize(items: Line[]): Line[] {
    const merged = new Map<string, number>();
    for (const i of items) {
      const id = i.productId.toLowerCase();
      merged.set(id, (merged.get(id) ?? 0) + i.quantity);
    }
    return [...merged]
      .map(([productId, quantity]) => ({ productId, quantity }))
      .sort((a, b) => a.productId.localeCompare(b.productId));
  }

  private hash(items: Line[], simulate?: PaymentOutcome): string {
    return createHash('sha256').update(JSON.stringify({ items, simulate: simulate ?? null })).digest('hex');
  }

  private toView(sale: Sale) {
    const { requestHash, ...rest } = sale; // never expose the internal hash
    return rest;
  }
}
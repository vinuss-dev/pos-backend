import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Payment } from '../src/database/entities/payment.entity';
import { Sale } from '../src/database/entities/sale.entity';
import {
  createTestApp, Fixture, get, getStock, loginAll, postSale, resetDb, seedFixture,
} from './test-utils';

describe('Sales (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let fx: Fixture;
  let t: Awaited<ReturnType<typeof loginAll>>;

  beforeAll(async () => {
    ({ app, ds } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(ds);
    fx = await seedFixture(ds);
    t = await loginAll(app);
  });

  const espressoSale = (quantity: number, extra: object = {}) => ({
    items: [{ productId: fx.espresso.id, quantity }],
    ...extra,
  });

  // ------------------------------------------------------------ 1. success and failure

  describe('successful and failed sales', () => {
    it('creates a PAID sale, uses the server price, and reduces stock', async () => {
      const res = await postSale(app, t.cashierA, 'sale-success-1', espressoSale(2)).expect(201);

      expect(res.body.replayed).toBeUndefined();
      expect(res.body.status).toBe('PAID');
      expect(res.body.totalAmount).toBe(24000); // 2 x 12000, calculated on the server
      expect(res.body.items[0].unitPrice).toBe(12000);
      expect(res.body.payment.status).toBe('SUCCESS');
      expect(res.body.requestHash).toBeUndefined(); // internal field is never exposed
      expect(await getStock(ds, fx.storeA.id, fx.espresso.id)).toBe(3);
    });

    it('rejects client-supplied prices', async () => {
      await postSale(app, t.cashierA, 'sale-price-1', {
        items: [{ productId: fx.espresso.id, quantity: 1, price: 1 }],
      }).expect(400);
      expect(await ds.getRepository(Sale).count()).toBe(0);
    });

    it('records a FAILED sale when payment fails, and does not touch stock', async () => {
      const res = await postSale(app, t.cashierA, 'sale-failed-1', espressoSale(2, { simulatePayment: 'FAILED' })).expect(402);

      expect(res.body.message).toBe('Payment failed');
      expect(res.body.sale.status).toBe('FAILED');
      expect(await getStock(ds, fx.storeA.id, fx.espresso.id)).toBe(5); // unchanged

      // The failed attempt is kept for audit
      const sales = await ds.getRepository(Sale).find();
      const payments = await ds.getRepository(Payment).find();
      expect(sales).toHaveLength(1);
      expect(sales[0].status).toBe('FAILED');
      expect(payments).toHaveLength(1);
      expect(payments[0].status).toBe('FAILED');
    });
  });

  // ------------------------------------------------------------ 2. insufficient inventory

  describe('insufficient inventory', () => {
    it('returns 409, saves nothing, and leaves stock unchanged', async () => {
      const res = await postSale(app, t.cashierA, 'sale-short-1', espressoSale(6)).expect(409);

      expect(res.body.message).toBe('Insufficient inventory');
      expect(res.body.shortages[0]).toMatchObject({ requested: 6, available: 5 });
      expect(await getStock(ds, fx.storeA.id, fx.espresso.id)).toBe(5);
      expect(await ds.getRepository(Sale).count()).toBe(0);
      expect(await ds.getRepository(Payment).count()).toBe(0); // payment was never attempted
    });

    it('rolls back the whole basket if any one line is short', async () => {
      await postSale(app, t.cashierA, 'sale-short-2', {
        items: [
          { productId: fx.sandwich.id, quantity: 1 }, // available
          { productId: fx.espresso.id, quantity: 99 }, // not available
        ],
      }).expect(409);

      expect(await getStock(ds, fx.storeA.id, fx.sandwich.id)).toBe(10); // sandwich untouched
    });
  });

  // ------------------------------------------------------------ 3. cross-tenant access

  describe('cross-tenant access is rejected', () => {
    it("cannot sell another merchant's product", async () => {
      await postSale(app, t.cashierB, 'sale-xt-1', espressoSale(1)).expect(404);

      expect(await getStock(ds, fx.storeA.id, fx.espresso.id)).toBe(5);
      expect(await ds.getRepository(Sale).count()).toBe(0);
    });

    it("cannot read another merchant's sale by id", async () => {
      const created = await postSale(app, t.cashierA, 'sale-xt-2', espressoSale(1)).expect(201);
      const saleId = created.body.id as string;

      await get(app, t.adminA, `/sales/${saleId}`).expect(200); // the owner can
      await get(app, t.adminB, `/sales/${saleId}`).expect(404); // another tenant cannot
      await get(app, t.cashierB, `/sales/${saleId}`).expect(404);
    });

    it("does not list another merchant's sales", async () => {
      await postSale(app, t.cashierA, 'sale-xt-3', espressoSale(1)).expect(201);

      const res = await get(app, t.adminB, '/sales').expect(200);
      expect(res.body.total).toBe(0);
      expect(res.body.data).toEqual([]);
    });

    it("cannot access another merchant's store by changing the id", async () => {
      await get(app, t.adminA, `/stores/${fx.storeB.id}/inventory`).expect(404);
      await get(app, t.cashierA, `/stores/${fx.storeB.id}/inventory`).expect(404);
      await get(app, t.adminA, `/sales?storeId=${fx.storeB.id}`).expect(404);
    });

    it("cannot read another merchant's product", async () => {
      await get(app, t.adminB, `/products/${fx.espresso.id}`).expect(404);
    });
  });

  // ------------------------------------------------------------ 4. duplicate requests

  describe('duplicate requests', () => {
    it('does not create a second sale when the same key is retried', async () => {
      const first = await postSale(app, t.cashierA, 'sale-dup-0001', espressoSale(2)).expect(201);
      const retry = await postSale(app, t.cashierA, 'sale-dup-0001', espressoSale(2)).expect(200);

      expect(retry.body.id).toBe(first.body.id); // same sale returned
      expect(retry.headers['idempotent-replayed']).toBe('true');
      expect(await ds.getRepository(Sale).count()).toBe(1);
      expect(await ds.getRepository(Payment).count()).toBe(1); // charged once
      expect(await getStock(ds, fx.storeA.id, fx.espresso.id)).toBe(3); // decremented once
    });

    it('rejects the same key used with a different request body', async () => {
      await postSale(app, t.cashierA, 'sale-dup-0002', espressoSale(2)).expect(201);
      await postSale(app, t.cashierA, 'sale-dup-0002', espressoSale(1)).expect(422);

      expect(await ds.getRepository(Sale).count()).toBe(1);
    });

    it('requires an Idempotency-Key header', async () => {
      const request = (await import('supertest')).default;
      await request(app.getHttpServer())
        .post('/sales')
        .set('Authorization', `Bearer ${t.cashierA}`)
        .send(espressoSale(1))
        .expect(400);
    });
  });
});
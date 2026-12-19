import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Payment } from '../src/database/entities/payment.entity';
import { Sale } from '../src/database/entities/sale.entity';
import { createTestApp, Fixture, getStock, loginAll, postSale, resetDb, seedFixture } from './test-utils';

describe('Sales concurrency (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let fx: Fixture;
  let t: Awaited<ReturnType<typeof loginAll>>;

  beforeAll(async () => {
    ({ app, ds } = await createTestApp());
    // A slow payment makes the two requests genuinely overlap, so the lock is really exercised
    process.env.PAYMENT_MOCK_DELAY_MS = '300';
  });

  afterAll(async () => {
    process.env.PAYMENT_MOCK_DELAY_MS = '0';
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(ds);
    fx = await seedFixture(ds); // espresso stock = 5
    t = await loginAll(app);
  });

  const body = () => ({ items: [{ productId: fx.espresso.id, quantity: 3 }] });

  it('stock 5, two POS terminals each sell 3: exactly one succeeds, no overselling', async () => {
    const results = await Promise.all([
      postSale(app, t.cashierA, 'pos-a-0001', body()),
      postSale(app, t.cashierA, 'pos-b-0001', body()),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await getStock(ds, fx.storeA.id, fx.espresso.id)).toBe(2);
    expect(await ds.getRepository(Sale).count()).toBe(1);
  });

  it('the same request sent twice at the same instant creates one sale and one charge', async () => {
    const results = await Promise.all([
      postSale(app, t.cashierA, 'pos-same-0001', body()),
      postSale(app, t.cashierA, 'pos-same-0001', body()),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(results[0].body.id ?? results[0].body.sale?.id).toBeDefined();
    expect(await ds.getRepository(Sale).count()).toBe(1);
    expect(await ds.getRepository(Payment).count()).toBe(1);
    expect(await getStock(ds, fx.storeA.id, fx.espresso.id)).toBe(2);
  });

  it('many parallel sales never take stock below zero', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        postSale(app, t.cashierA, `pos-many-000${i}`, { items: [{ productId: fx.espresso.id, quantity: 1 }] }),
      ),
    );

    const ok = results.filter((r) => r.status === 201).length;
    expect(ok).toBe(5); // exactly the 5 units in stock
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(await getStock(ds, fx.storeA.id, fx.espresso.id)).toBe(0);
  });
});
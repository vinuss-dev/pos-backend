import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { Inventory } from '../src/database/entities/inventory.entity';
import { Merchant } from '../src/database/entities/merchant.entity';
import { Product } from '../src/database/entities/product.entity';
import { Store } from '../src/database/entities/store.entity';
import { Role, User } from '../src/database/entities/user.entity';

export const PASSWORD = 'Password@123';

export async function createTestApp() {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  const ds = app.get(DataSource);

  // Safety: these tests TRUNCATE tables. Never allow them on the dev database.
  if (ds.options.database !== 'pos_test') {
    await app.close();
    throw new Error(`Refusing to run tests against "${String(ds.options.database)}"`);
  }

  await ds.runMigrations(); // the test DB is built by the same migrations as production
  return { app, ds };
}

export async function resetDb(ds: DataSource) {
  await ds.query(
    'TRUNCATE TABLE payments, sale_items, sales, inventory, products, users, stores, merchants RESTART IDENTITY CASCADE',
  );
}

// Two merchants, one store each. Merchant A: espresso (5 in stock) and sandwich. Merchant B: tea.
export async function seedFixture(ds: DataSource) {
  const hash = await bcrypt.hash(PASSWORD, 4); // low cost = fast tests

  const [merchantA, merchantB] = await ds.manager.save(Merchant, [{ name: 'Merchant A' }, { name: 'Merchant B' }]);

  const [storeA, storeB] = await ds.manager.save(Store, [
    { merchantId: merchantA.id, name: 'Store A1' },
    { merchantId: merchantB.id, name: 'Store B1' },
  ]);

  await ds.manager.save(User, [
    { email: 'cashier.a@test.com', passwordHash: hash, role: Role.STORE_USER, merchantId: merchantA.id, storeId: storeA.id },
    { email: 'admin.a@test.com', passwordHash: hash, role: Role.MERCHANT_ADMIN, merchantId: merchantA.id, storeId: null },
    { email: 'cashier.b@test.com', passwordHash: hash, role: Role.STORE_USER, merchantId: merchantB.id, storeId: storeB.id },
    { email: 'admin.b@test.com', passwordHash: hash, role: Role.MERCHANT_ADMIN, merchantId: merchantB.id, storeId: null },
  ]);

  const [espresso, sandwich] = await ds.manager.save(Product, [
    { merchantId: merchantA.id, sku: 'ESP-001', name: 'Espresso', price: 12000 },
    { merchantId: merchantA.id, sku: 'SAN-001', name: 'Sandwich', price: 25000 },
  ]);
  const [tea] = await ds.manager.save(Product, [
    { merchantId: merchantB.id, sku: 'TEA-001', name: 'Tea', price: 8000 },
  ]);

  await ds.manager.save(Inventory, [
    { storeId: storeA.id, productId: espresso.id, quantity: 5 },
    { storeId: storeA.id, productId: sandwich.id, quantity: 10 },
    { storeId: storeB.id, productId: tea.id, quantity: 10 },
  ]);

  return { merchantA, merchantB, storeA, storeB, espresso, sandwich, tea };
}

export type Fixture = Awaited<ReturnType<typeof seedFixture>>;

async function login(app: INestApplication, email: string): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password: PASSWORD })
    .expect(200);
  return res.body.accessToken as string;
}

// Real logins through the real auth endpoint
export async function loginAll(app: INestApplication) {
  const [cashierA, adminA, cashierB, adminB] = await Promise.all([
    login(app, 'cashier.a@test.com'),
    login(app, 'admin.a@test.com'),
    login(app, 'cashier.b@test.com'),
    login(app, 'admin.b@test.com'),
  ]);
  return { cashierA, adminA, cashierB, adminB };
}

export function postSale(app: INestApplication, token: string, key: string, body: object) {
  return request(app.getHttpServer())
    .post('/sales')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', key)
    .send(body);
}

export function get(app: INestApplication, token: string, url: string) {
  return request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${token}`);
}

export async function getStock(ds: DataSource, storeId: string, productId: string): Promise<number> {
  const row = await ds.getRepository(Inventory).findOneByOrFail({ storeId, productId });
  return row.quantity;
}
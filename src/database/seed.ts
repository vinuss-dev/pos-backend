import * as bcrypt from 'bcrypt';
import dataSource from './data-source';
import { Inventory } from './entities/inventory.entity';
import { Merchant } from './entities/merchant.entity';
import { Product } from './entities/product.entity';
import { Store } from './entities/store.entity';
import { Role, User } from './entities/user.entity';

async function seed() {
  await dataSource.initialize();

  if ((await dataSource.getRepository(Merchant).count()) > 0) {
    console.log('Database already seeded, skipping.');
    await dataSource.destroy();
    return;
  }

  const passwordHash = await bcrypt.hash('Password@123', 10);

  await dataSource.transaction(async (m) => {
    const [merchantA, merchantB] = await m.save(Merchant, [
      { name: 'Merchant A' },
      { name: 'Merchant B' },
    ]);

    const [store1, store2, store3] = await m.save(Store, [
      { merchantId: merchantA.id, name: 'Store 1' },
      { merchantId: merchantA.id, name: 'Store 2' },
      { merchantId: merchantB.id, name: 'Store 3' },
    ]);

    await m.save(User, [
      { email: 'admin.a@example.com', passwordHash, role: Role.MERCHANT_ADMIN, merchantId: merchantA.id, storeId: null },
      { email: 'cashier1@example.com', passwordHash, role: Role.STORE_USER, merchantId: merchantA.id, storeId: store1.id },
      { email: 'cashier2@example.com', passwordHash, role: Role.STORE_USER, merchantId: merchantA.id, storeId: store2.id },
      { email: 'admin.b@example.com', passwordHash, role: Role.MERCHANT_ADMIN, merchantId: merchantB.id, storeId: null },
      { email: 'cashier3@example.com', passwordHash, role: Role.STORE_USER, merchantId: merchantB.id, storeId: store3.id },
    ]);

    const productsA = await m.save(Product, [
      { merchantId: merchantA.id, sku: 'ESP-001', name: 'Espresso', price: 12000 },
      { merchantId: merchantA.id, sku: 'SAN-001', name: 'Sandwich', price: 25000 },
      { merchantId: merchantA.id, sku: 'WAT-001', name: 'Water Bottle', price: 2000 },
    ]);
    const productsB = await m.save(Product, [
      { merchantId: merchantB.id, sku: 'TEA-001', name: 'Tea', price: 8000 },
      { merchantId: merchantB.id, sku: 'COO-001', name: 'Cookie', price: 5000 },
    ]);

    const rows: Partial<Inventory>[] = [];
    for (const store of [store1, store2]) {
      for (const p of productsA) {
        // Store 1 Espresso has stock = 5 to demo the concurrency scenario
        const qty = store.id === store1.id && p.sku === 'ESP-001' ? 5 : 50;
        rows.push({ storeId: store.id, productId: p.id, quantity: qty });
      }
    }
    for (const p of productsB) {
      rows.push({ storeId: store3.id, productId: p.id, quantity: 50 });
    }
    await m.save(Inventory, rows);
  });

  console.log('Seed complete.');
  await dataSource.destroy();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
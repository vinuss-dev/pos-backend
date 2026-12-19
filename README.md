# Multi-Tenant POS Sales & Inventory API

NestJS · TypeScript · PostgreSQL · TypeORM · Redis · Jest

A multi-tenant POS backend. Merchants own stores, stores own inventory, and store users create sales
that are transactionally consistent, safe under concurrency, and safe to retry.

## 1. Setup

Prerequisites: Node 20+, Docker.

```bash
cp .env.example .env          # Windows: copy .env.example .env
docker compose up -d          # Postgres (host port 5434) + Redis
npm install
npm run migration:run         # create the schema
npm run seed                  # sample data
npm run start:dev             # http://localhost:3000
```

Postgres is exposed on host port **5434** (not 5432) so it does not clash with a local PostgreSQL install.
Change `DB_PORT` in `.env` if you prefer another port.

### Environment variables (`.env.example`)

| Variable | Purpose |
|---|---|
| `PORT` | API port |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | PostgreSQL connection |
| `REDIS_HOST`, `REDIS_PORT` | Redis connection |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Token signing |
| `PAYMENT_MOCK_OUTCOME` | Default mock result: `SUCCESS` or `FAILED` |
| `PAYMENT_MOCK_DELAY_MS` | Artificial payment latency (useful to demo concurrency) |

### Seed logins (password for all: `Password@123`)

| Email | Role | Scope |
|---|---|---|
| admin.a@example.com | MERCHANT_ADMIN | Merchant A (Stores 1 and 2) |
| cashier1@example.com | STORE_USER | Store 1 (Merchant A). Espresso stock = 5 |
| cashier2@example.com | STORE_USER | Store 2 (Merchant A) |
| admin.b@example.com | MERCHANT_ADMIN | Merchant B |
| cashier3@example.com | STORE_USER | Store 3 (Merchant B) |

### Tests

```bash
npm test             # unit tests (payment provider)
npm run test:e2e     # end-to-end tests against the real `pos_test` database
```

The e2e tests need `docker compose up -d`. They run the real migrations on `pos_test`, and a guard refuses
to run against any other database. If `pos_test` is missing (the init script only runs on first container
creation): `docker compose exec postgres psql -U pos_user -d pos_db -c "CREATE DATABASE pos_test;"`

Covered: successful sale, failed payment, insufficient inventory, cross-tenant rejection, duplicate request,
plus bonus concurrency tests (two parallel sales on stock 5, identical parallel requests, 8 parallel sales
on 5 units).

### Postman

Import `postman/POS-API.postman_collection.json` and run the collection. It logs in, stores tokens and ids,
and asserts the expected status of every request. A concurrency script is in
`scripts/concurrency-demo.js <productId>` (set `PAYMENT_MOCK_DELAY_MS=3000` to see the overlap).

## 2. API summary

| Method and path | Who | Notes |
|---|---|---|
| `POST /auth/login` | public | returns a JWT |
| `GET /products`, `GET /products/:id` | any user | merchant-scoped, Redis-cached |
| `POST /products`, `PATCH /products/:id`, `DELETE /products/:id` | MERCHANT_ADMIN | delete is a soft delete |
| `GET /stores/:storeId/inventory` | any user | store-scoped, store access verified |
| `PUT /stores/:storeId/inventory/:productId` | MERCHANT_ADMIN | set absolute quantity |
| `PATCH /stores/:storeId/inventory/:productId/adjust` | MERCHANT_ADMIN | atomic +/- delta |
| `POST /sales` | STORE_USER | requires `Idempotency-Key` header |
| `GET /sales`, `GET /sales/:id` | any user | store users see their store, admins see their merchant |

## 3. Database and schema decisions

`merchants → stores → users`, `products` (per merchant), `inventory` (per store and product), `sales →
sale_items`, `payments`. Schema changes happen only through migrations (`synchronize: false`).

- **UUID primary keys**: ids cannot be guessed or enumerated.
- **Money in integer minor units (paise)**: no floating point errors.
- **`UNIQUE(merchant_id, sku)`** on products.
- **`UNIQUE(store_id, product_id)`** on inventory: one stock row per product per store, and a single row to lock.
- **`CHECK (quantity >= 0)`** on inventory: the database is the last line of defence against overselling.
- **`UNIQUE(store_id, idempotency_key)`** on sales: the hard guarantee against duplicate sales.
- **`sale_items.unit_price` is a snapshot**: later price changes do not rewrite history.
- **`ON DELETE RESTRICT`** on foreign keys: sales history cannot be deleted by accident.
- **`CHECK` on users**: a non-admin must belong to a store.
- **Indexes**: foreign keys, plus `(store_id, created_at)` on sales for listing.
- **`merchant_id` on sales** is deliberate denormalisation, so tenant-scoped queries need no joins.

## 4. Tenant isolation

- `merchantId`, `storeId` and `role` come **from the signed JWT, never from the request body or query**.
  DTOs use `whitelist` + `forbidNonWhitelisted`, so a client cannot even send them.
- Every repository query is scoped by `merchant_id` or `store_id` (for example `WHERE id = ? AND merchant_id = ?`).
- A store id in a URL is resolved by `TenantAccessService`. A store user can only use their own store, and
  an admin only stores in their merchant.
- Cross-tenant access returns **404, not 403**, so the existence of another tenant's data is never revealed.
- Redis cache keys include the merchant id.
- Roles: `MERCHANT_ADMIN` (manage products and stock, view all sales in their merchant) and `STORE_USER`
  (create sales and view their store's sales).

## 5. Transactions and concurrency

`POST /sales` runs in **one database transaction**:

1. Take a transaction-scoped advisory lock on `store + idempotency key`.
2. If a sale already exists for that key, return it (see section 6).
3. Load products from the database (merchant-scoped) and use **server-side prices**. The cache is never used for money.
4. `SELECT ... FOR UPDATE` the inventory rows, ordered by product id.
5. Check stock; if short, respond 409 and roll back.
6. Compute the total on the server.
7. Charge through the `PaymentProvider` interface.
8. Payment success: decrement stock and save the sale as `PAID`. Payment failure: save the sale as `FAILED` and leave stock alone.
9. Commit (locks released). A failed payment responds **402 after the commit**, so the audit record is kept.

**Stock = 5, two POS sell 3 each:** POS A locks the row. POS B waits at step 4. After A commits (stock 2), B
re-reads 2, fails the stock check and gets 409. Locking rows in a consistent order prevents deadlocks, and
the CHECK constraint is a second safety net.

**Why pessimistic locking?** A popular product in one store is a hot row. Waiting briefly on a lock is simpler and more
predictable than optimistic retries.

## 6. Idempotency

- The client sends an `Idempotency-Key` header (8-100 characters).
- The key is stored on the sale, with a **request hash** of the normalised basket.
- Retry with the same key and the same body: the **original sale is returned** (HTTP 200 + `Idempotent-Replayed: true`). No second sale, charge or stock change.
- Same key but a different body: **422**.
- Concurrent duplicates: the advisory lock makes the second request wait, then replay the first one's result **before** the payment is called, so there is no double charge.
- `UNIQUE(store_id, idempotency_key)` is the backstop, and the service handles the unique-violation by returning the winning sale.
- A failed payment is stored under its key. Retrying a failed payment needs a **new** key.

## 7. Payment abstraction

`PaymentProvider` is an interface injected through a token. `MockPaymentProvider` returns `SUCCESS` or `FAILED`
(chosen per request via `simulatePayment`, or by `PAYMENT_MOCK_OUTCOME`). Only `PaymentsModule` names the
concrete class, so replacing it with a real gateway is a one-line change. The sales service does not know about the mock.

## 8. Redis: caching

Redis caches the read-heavy product catalogue (`GET /products` and `GET /products/:id`).

- Cache-aside with a 60 second TTL as a safety net.
- Writes (create, update, delete) invalidate the affected keys.
- Keys include the merchant id (`products:{merchantId}:list`).
- If Redis is down, errors are treated as cache misses and the API keeps working.
- Sales never read prices from the cache.

## 9. Trade-offs and assumptions

- The payment call runs **inside** the transaction, so the stock lock is held during the network call. Acceptable for a mock.
  In production: reserve stock, charge outside the transaction, then confirm or release the reservation.
- `simulatePayment` exists only to exercise failure paths. It must be disabled outside test environments.
- Role and tenant live in the JWT, so role changes take effect when the token expires. There are no refresh tokens.
- Idempotency keys never expire. A cleanup job would remove old ones.
- The database does not enforce that a product's merchant matches the store's merchant. The service validates it.
  A composite foreign key would enforce it in the schema.
- Cache invalidation is not atomic with the database write. The TTL bounds any staleness. No stampede protection.
- Only cash-register style sales (PAID or FAILED). No refunds, partial payments, taxes or discounts.
- Only `STORE_USER` can create sales, and only `MERCHANT_ADMIN` can change products and stock.
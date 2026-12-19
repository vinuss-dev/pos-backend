// usage: node scripts/concurrency-demo.js <espressoProductId>
const base = 'http://localhost:3000';
const productId = process.argv[2];

async function main() {
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'cashier1@example.com', password: 'Password@123' }),
  });
  const { accessToken } = await login.json();

  const sell = (key) =>
    fetch(`${base}/sales`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'Idempotency-Key': key,
      },
      body: JSON.stringify({ items: [{ productId, quantity: 3 }] }),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

  const stamp = Date.now();
  const results = await Promise.all([sell(`pos-a-${stamp}`), sell(`pos-b-${stamp}`)]);
  results.forEach((r, i) => console.log(`POS ${i === 0 ? 'A' : 'B'} ->`, r.status, r.body.message ?? r.body.status));
}
main();
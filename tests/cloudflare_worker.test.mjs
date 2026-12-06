import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'polo-cloudflare-test-'));
process.env.DB_PATH = path.join(testDirectory, 'worker.db');
process.env.ADMIN_PASSWORD = 'admin';
process.env.HOST = '127.0.0.1';
process.env.UPLOAD_DIR = path.join(testDirectory, 'uploads');
process.env.NODE_ENV = 'test';

const database = (await import('../server/db.js')).default;
const { default: workerModule } = await import('../cloudflare/worker.mjs');
const worker = workerModule;
const teamDomain = 'polo-team.cloudflareaccess.com';
const audience = 'polo-admin-audience';
const adminEmail = 'admin@example.com';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'worker-test-key', alg: 'RS256', use: 'sig' };
const originalFetch = globalThis.fetch;
function accessToken() {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'worker-test-key' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({
    iss: `https://${teamDomain}`,
    aud: [audience],
    exp: Math.floor(Date.now() / 1000) + 60,
    email: adminEmail,
    name: 'Store Admin',
  })).toString('base64url');
  const input = `${header}.${claims}`;
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')}`;
}

function d1Binding() {
  function statement(sql, params) {
    const bindings = params.map((param) => param instanceof ArrayBuffer ? Buffer.from(param) : param);
    return {
      sql,
      params: bindings,
      first: () => database.queryGet(sql, bindings),
      all: async () => ({ results: await database.queryAll(sql, bindings) }),
      run: async () => {
        const result = await database.queryRun(sql, bindings);
        return { meta: { last_row_id: result.lastID, changes: result.changes } };
      },
    };
  }
  return {
    prepare(sql) {
      return { bind: (...params) => statement(sql, params) };
    },
    async batch(statements) {
      return database.withTransaction(async (queries) => {
        const results = [];
        for (const item of statements) {
          const result = await queries.queryRun(item.sql, item.params);
          results.push({ meta: { last_row_id: result.lastID, changes: result.changes } });
        }
        return results;
      });
    },
  };
}

const assets = {
  async fetch(request) {
    const pathname = new URL(request.url).pathname;
    const filename = pathname === '/index.html' || pathname === '/admin.html'
      ? path.join(process.cwd(), 'public', pathname.slice(1))
      : path.join(process.cwd(), 'public', pathname.replace(/^\/+/, ''));
    if (!fs.existsSync(filename)) return new Response('Not found', { status: 404 });
    return new Response(fs.readFileSync(filename));
  },
};

const env = {
  DB: d1Binding(),
  ASSETS: assets,
  ACCESS_TEAM_DOMAIN: teamDomain,
  ACCESS_AUD: audience,
  ADMIN_EMAIL: adminEmail,
};

before(async () => {
  await database.initDatabase();
  await database.queryRun(`
    CREATE TABLE admin_sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, username TEXT NOT NULL, role TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
  `);
  await database.queryRun(`
    CREATE TABLE uploads (
      filename TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      data BLOB NOT NULL CHECK (length(data) <= 1500000),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  globalThis.fetch = async (url) => {
    if (String(url) === `https://${teamDomain}/cdn-cgi/access/certs`) return Response.json({ keys: [jwk] });
    return originalFetch(url);
  };
});

after(async () => {
  globalThis.fetch = originalFetch;
  await new Promise((resolve, reject) => database.db.close((error) => error ? reject(error) : resolve()));
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

test('Cloudflare Worker serves the store, checks out atomically, and restricts admin operations to Access', async () => {
  const base = 'https://store.example.com';
  const publicProducts = await worker.fetch(new Request(base + '/api/products'), env);
  assert.equal(publicProducts.status, 200);
  const products = await publicProducts.json();
  assert.equal(products.length, 5);
  assert.equal(Object.hasOwn(products[0].variants[0], 'stock'), false);

  const storeResponse = await worker.fetch(new Request(base + '/'), env);
  assert.equal(storeResponse.status, 200);
  assert.match(await storeResponse.text(), /<title>POLO mart/);

  const blocked = await worker.fetch(new Request(base + '/admin'), env);
  assert.equal(blocked.status, 401);

  const assertion = accessToken();
  const adminPage = await worker.fetch(new Request(base + '/admin', {
    headers: { 'Cf-Access-Jwt-Assertion': assertion },
  }), env);
  assert.equal(adminPage.status, 200);
  assert.match(await adminPage.text(), /admin-auth-mode" content="cloudflare-access"/);

  const login = await worker.fetch(new Request(base + '/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': assertion },
    body: '{}',
  }), env);
  assert.equal(login.status, 200);
  const sessionCookie = login.headers.get('Set-Cookie').split(';')[0];

  const adminProductsResponse = await worker.fetch(new Request(base + '/api/admin/products', {
    headers: { 'Cf-Access-Jwt-Assertion': assertion, Cookie: sessionCookie },
  }), env);
  assert.equal(adminProductsResponse.status, 200);
  const adminProducts = await adminProductsResponse.json();
  const navyVariant = adminProducts.find(({ slug }) => slug === 'classic-navy-polo')
    .variants.find(({ size_label }) => size_label === 'M');
  assert.equal(typeof navyVariant.stock, 'number');

  const noSession = await worker.fetch(new Request(base + '/api/admin/products', {
    headers: { 'Cf-Access-Jwt-Assertion': assertion },
  }), env);
  assert.equal(noSession.status, 401);

  const updateVariant = await worker.fetch(new Request(`${base}/api/admin/variants/${navyVariant.id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Cf-Access-Jwt-Assertion': assertion,
      Cookie: sessionCookie,
      Origin: base,
    },
    body: JSON.stringify({ stock: 9 }),
  }), env);
  assert.equal(updateVariant.status, 200);
  const updatedProducts = await (await worker.fetch(new Request(base + '/api/admin/products', {
    headers: { 'Cf-Access-Jwt-Assertion': assertion, Cookie: sessionCookie },
  }), env)).json();
  assert.equal(updatedProducts.find(({ slug }) => slug === 'classic-navy-polo')
    .variants.find(({ id }) => id === navyVariant.id).stock, 9);

  const category = await worker.fetch(new Request(base + '/api/admin/categories', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cf-Access-Jwt-Assertion': assertion,
      Cookie: sessionCookie,
      Origin: base,
    },
    body: JSON.stringify({ slug: 'bags', name_bn: 'ব্যাগ', name_en: 'Bags', is_active: true }),
  }), env);
  assert.equal(category.status, 201);
  const product = await worker.fetch(new Request(base + '/api/admin/products', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cf-Access-Jwt-Assertion': assertion,
      Cookie: sessionCookie,
      Origin: base,
    },
    body: JSON.stringify({
      name_bn: 'ক্যানভাস ব্যাগ',
      name_en: 'Canvas Bag',
      category: 'bags',
      primary_image: '/assets/branding/polo-mart-logo.webp',
      variants: [{ size_label: 'One size', price: 300, regular_price: 450, stock: 1, is_default: true }],
    }),
  }), env);
  assert.equal(product.status, 201);
  const productId = (await product.json()).id;
  assert.equal(Number.isSafeInteger(productId), true);
  const publicBag = await worker.fetch(new Request(base + '/api/products/canvas-bag'), env);
  assert.equal(publicBag.status, 200);
  assert.equal(Object.hasOwn((await publicBag.json()).variants[0], 'stock'), false);

  const website = await (await worker.fetch(new Request(base + '/api/admin/website', {
    headers: { 'Cf-Access-Jwt-Assertion': assertion, Cookie: sessionCookie },
  }), env)).json();
  website.settings.payments.bkash.name_en = 'bKash Store';
  const savePayments = await worker.fetch(new Request(base + '/api/admin/payments', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Cf-Access-Jwt-Assertion': assertion,
      Cookie: sessionCookie,
      Origin: base,
    },
    body: JSON.stringify({
      payments: website.settings.payments,
      revision: website.revisions.payments,
    }),
  }), env);
  assert.equal(savePayments.status, 200);
  assert.equal((await savePayments.json()).payments.bkash.name_en, 'bKash Store');

  const image = fs.readFileSync(path.join(process.cwd(), 'public', 'assets', 'branding', 'polo-mart-logo.webp'));
  const upload = await worker.fetch(new Request(base + '/api/admin/images', {
    method: 'POST',
    headers: {
      'Content-Type': 'image/webp',
      'Cf-Access-Jwt-Assertion': assertion,
      Cookie: sessionCookie,
      Origin: base,
    },
    body: image,
  }), env);
  assert.equal(upload.status, 201);
  const uploaded = await upload.json();
  const servedImage = await worker.fetch(new Request(base + uploaded.url), env);
  assert.equal(servedImage.status, 200);
  assert.equal(servedImage.headers.get('Content-Type'), 'image/webp');
  assert.deepEqual(Buffer.from(await servedImage.arrayBuffer()), image);

  const oversizedImage = await worker.fetch(new Request(base + '/api/admin/images', {
    method: 'POST',
    headers: {
      'Content-Type': 'image/png',
      'Cf-Access-Jwt-Assertion': assertion,
      Cookie: sessionCookie,
      Origin: base,
    },
    body: Buffer.alloc(1_500_001),
  }), env);
  assert.equal(oversizedImage.status, 413);

  const customerOrder = await worker.fetch(new Request(base + '/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customer_name: 'Test Shopper',
      customer_phone: '01700000001',
      delivery_address: 'Test address, Cox’s Bazar',
      delivery_zone: 'coxs_bazar',
      payment_method: 'cod',
      items: [{ variant_id: navyVariant.id, quantity: 1 }],
    }),
  }), env);
  assert.equal(customerOrder.status, 201);
  const order = await customerOrder.json();
  const tracked = await worker.fetch(new Request(base + '/api/orders/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order_code: order.order_code, phone: '01700000001' }),
  }), env);
  assert.equal(tracked.status, 200);
  assert.equal((await tracked.json()).items.length, 1);

  const workbook = await worker.fetch(new Request(base + '/api/admin/orders/export.xlsx', {
    headers: { 'Cf-Access-Jwt-Assertion': assertion, Cookie: sessionCookie },
  }), env);
  assert.equal(workbook.status, 200);
  assert.equal(workbook.headers.get('Content-Type'),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const backup = await worker.fetch(new Request(base + '/api/admin/export', {
    headers: { 'Cf-Access-Jwt-Assertion': assertion, Cookie: sessionCookie },
  }), env);
  assert.equal(backup.status, 200);
  assert.equal((await backup.json()).orders.length, 1);

  await worker.fetch(new Request(base + '/api/admin/logout', {
    method: 'POST',
    headers: {
      'Cf-Access-Jwt-Assertion': assertion,
      Cookie: sessionCookie,
    },
  }), env);
  const loggedOut = await worker.fetch(new Request(base + '/api/admin/products', {
    headers: { 'Cf-Access-Jwt-Assertion': assertion, Cookie: sessionCookie },
  }), env);
  assert.equal(loggedOut.status, 401);
});

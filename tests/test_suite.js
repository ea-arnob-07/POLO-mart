const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'polo-mart-test-'));
process.env.DB_PATH = path.join(testDirectory, 'test.db');
process.env.ADMIN_PASSWORD = 'admin';
process.env.HOST = '127.0.0.1';
process.env.UPLOAD_DIR = path.join(testDirectory, 'uploads');
process.env.NODE_ENV = 'test';
process.env.DELIVERY_FEE_COXS_BAZAR = '70';
process.env.DELIVERY_FEE_OUTSIDE_COXS_BAZAR = '150';
process.env.HOTLINE_PHONE = '01711237482';
process.env.WHATSAPP_PHONE = '8801711237482';
process.env.MOBILE_PAYMENT_NUMBER = '01313602221';
process.env.SUPPORT_EMAIL = 'shafiulazam7482@gmail.com';

const { app } = require('../server/server');
const { db, initDatabase, queryGet, queryAll, queryRun } = require('../server/db');

let server;
let baseUrl;
let catalogue;

before(async () => {
  await initDatabase();
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  catalogue = await (await fetch(`${baseUrl}/api/products`)).json();
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve, reject) => db.close((error) => error ? reject(error) : resolve()));
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

async function request(url, data, method = 'POST', token) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'x-admin-token': token } : {}),
    },
    body: JSON.stringify(data),
  });
  return { status: response.status, body: await response.json() };
}

function size(slug, label) {
  return catalogue.find((product) => product.slug === slug).variants.find((variant) => variant.size_label === label);
}

function checkout(items, fields = {}) {
  return request('/api/checkout', {
    customer_name: 'Test Shopper',
    customer_phone: '01700000001',
    delivery_address: 'Test address, Cox’s Bazar',
    delivery_zone: 'coxs_bazar',
    payment_method: 'cod',
    items,
    ...fields,
  });
}

test('Five visible products in four categories include 19 sizes and valid images', async () => {
  assert.equal(catalogue.length, 5);
  assert.deepEqual([...new Set(catalogue.map((product) => product.category))],
    ['polo', 'tshirt', 'pants', 'accessories']);
  assert.equal(catalogue.flatMap((product) => product.variants).length, 19);
  assert.equal(size('classic-navy-polo', 'M').price, 650);
  assert.equal(size('classic-navy-polo', 'M').regular_price, 850);
  assert.equal(size('ivory-tipped-polo', 'L').price, 750);

  for (const product of catalogue) {
    assert.equal(product.variants.filter((variant) => variant.is_default).length, 1);
    for (const variant of product.variants) {
      assert.equal(Object.hasOwn(variant, 'stock'), false);
      assert.equal(typeof variant.in_stock, 'boolean');
    }
    const response = await fetch(`${baseUrl}${product.primary_image}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/webp');
  }
  const detail = await (await fetch(`${baseUrl}/api/products/classic-navy-polo`)).json();
  assert.equal(Object.hasOwn(detail.variants[0], 'stock'), false);
  assert.equal(typeof detail.variants[0].in_stock, 'boolean');
});

test('POLO mart uses the supplied social and contact details', async () => {
  const html = await (await fetch(baseUrl)).text();
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>POLO mart/);
  assert.match(html, /<a class="footer-admin-link" href="\/admin" aria-label="Admin login">Admin<\/a>/);
  assert.doesNotMatch(html, /POLO mart ফ্যাশন আউটলেট/);
  assert.doesNotMatch(html, /comparison-features-row|feature-pillar-box|pillar_[1-4]_(title|desc)/);
  assert.doesNotMatch(html, /announcement-toggle/);
  assert.match(html, /https:\/\/facebook\.com\/ea\.arnob\.07/);
  assert.match(html, /https:\/\/www\.instagram\.com\/estiuk_arnob_\?avpt=bGdqdDIxNmRnNzc1&amp;utm_source=qr/);
  const settings = await (await fetch(`${baseUrl}/api/settings`)).json();
  assert.equal(settings.contact_whatsapp, '8801711237482');
  assert.equal(settings.contact_email, 'shafiulazam7482@gmail.com');
  assert.equal(settings.mobile_payment_number, '01313602221');
  assert.equal(settings.announcement.slides[0].text_bn, 'সমগ্র বাংলাদেশে ছাড়কৃত মূল্যে পোলো টি-শার্ট কিনুন');
  assert.equal(settings.announcement.slides[0].text_en, 'Polo Shirts at Special Prices Across Bangladesh');
  assert.equal(settings.announcement.slides[0].link, '#shop');
  assert.equal(settings.announcement.slides.length, 3);
  assert.equal(settings.announcement.slides[1].text_bn, 'পছন্দের পোলো টি-শার্টে আকর্ষণীয় ছাড়');
  assert.equal(settings.announcement.slides[2].text_bn, 'সাইজ ও পণ্যের বিস্তারিত দেখে সহজেই অর্ডার করুন');
  assert.match(settings.business_address, /এন্ডারসন রোড.*ইউজানা সেন্টার.*কক্সবাজার/);
});

test('Polo Duo checkout snapshots both sizes at their sale prices and supports tracking', async () => {
  const navy = size('classic-navy-polo', 'M');
  const ivory = size('ivory-tipped-polo', 'L');
  const result = await checkout([
    { variant_id: navy.id, quantity: 1, price: 999 },
    { variant_id: ivory.id, quantity: 1 },
  ]);
  assert.equal(result.status, 201);
  const order = result.body;
  assert.match(order.order_code, /^PM-\d{4}-[A-F0-9]{8}$/);
  assert.equal(order.subtotal, 1400);
  assert.equal(order.delivery_fee, 70);
  assert.equal(order.total_amount, 1470);
  assert.equal(order.payment_status, 'unpaid');
  const orderItems = await queryAll('SELECT * FROM order_items WHERE order_id = ? ORDER BY id;', [order.order_id]);
  assert.deepEqual(orderItems.map((item) => [item.size_label, item.unit_price]), [['M', 650], ['L', 750]]);
  const movement = await queryGet(
    'SELECT * FROM inventory_movements WHERE variant_id = ? ORDER BY id DESC LIMIT 1;',
    [navy.id]
  );
  assert.equal(movement.change_type, 'order_placed');
  assert.equal(movement.new_stock, movement.previous_stock - 1);

  const tracking = await request('/api/orders/track', { order_code: order.order_code, phone: '01700000001' });
  assert.equal(tracking.status, 200);
  assert.equal(tracking.body.items.length, 2);
  const otherPhone = await request('/api/orders/track', { order_code: order.order_code, phone: '01700000002' });
  assert.equal(otherPhone.status, 404);
});

test('Three mobile payment methods show the configured number and await verification', async () => {
  const variant = size('navy-cotton-cap', 'One size');
  for (const method of ['bkash', 'nagad', 'rocket']) {
    const result = await checkout([{ variant_id: variant.id, quantity: 1 }], {
      delivery_zone: 'outside_coxs_bazar',
      payment_method: method,
    });
    assert.equal(result.status, 201);
    assert.equal(result.body.delivery_fee, 150);
    assert.equal(result.body.total_amount, 500);
    assert.equal(result.body.payment_method, method);
    assert.equal(result.body.payment_status, 'pending_verification');
    assert.equal(result.body.payment_number, '01313602221');
    assert.match(result.body.whatsapp_url, /^https:\/\/wa\.me\/8801711237482\?text=/);
  }
});

test('Checkout validates phone, quantity, and combined stock for repeated sizes', async () => {
  const variant = size('ivory-tipped-polo', 'XL');
  const before = await queryGet('SELECT stock FROM product_variants WHERE id = ?;', [variant.id]);
  assert.equal((await checkout([{ variant_id: variant.id, quantity: 1 }], { customer_phone: '12345' })).status, 400);
  assert.equal((await checkout([{ variant_id: variant.id, quantity: -5 }])).status, 400);
  const overStock = await checkout([
    { variant_id: variant.id, quantity: before.stock },
    { variant_id: variant.id, quantity: 1 },
  ]);
  assert.equal(overStock.status, 400);
  assert.equal(Object.hasOwn(overStock.body.params, 'count'), false);
  const stored = await queryGet('SELECT stock FROM product_variants WHERE id = ?;', [variant.id]);
  assert.equal(stored.stock, before.stock);
});

test('Concurrent orders for the last unit of one size reserve it once', async () => {
  const variant = size('sand-chinos', '36');
  await queryRun('UPDATE product_variants SET stock = 1 WHERE id = ?;', [variant.id]);
  const item = [{ variant_id: variant.id, quantity: 1 }];
  const orders = await Promise.all([
    checkout(item),
    checkout(item, { customer_phone: '01900000002' }),
  ]);
  assert.deepEqual(orders.map((order) => order.status).sort(), [201, 400]);
  assert.equal((await queryGet('SELECT stock FROM product_variants WHERE id = ?;', [variant.id])).stock, 0);
  const publicVariant = (await getJson('/api/products')).flatMap((product) => product.variants).find(({ id }) => id === variant.id);
  assert.equal(publicVariant.in_stock, false);
  assert.equal(Object.hasOwn(publicVariant, 'stock'), false);
});

test('Admin login protects inventory and supports updating the size price and stock', async () => {
  const url = `${baseUrl}/api/admin/orders`;
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/admin/products`)).status, 401);
  assert.equal((await request('/api/admin/login', { username: 'admin', password: 'Invalid password' })).status, 401);
  const login = await request('/api/admin/login', { username: 'admin', password: process.env.ADMIN_PASSWORD });
  assert.equal(login.status, 200);
  assert.equal((await fetch(url, { headers: { 'x-admin-token': login.body.token } })).status, 200);

  const variant = size('charcoal-crew-tee', 'L');
  const publicVariant = variant;
  assert.equal(Object.hasOwn(publicVariant, 'stock'), false);
  assert.equal(typeof publicVariant.in_stock, 'boolean');
  const updated = await request(`/api/admin/variants/${variant.id}`,
    { price: 400, regular_price: 500, stock: 9 }, 'PATCH', login.body.token);
  assert.equal(updated.status, 200);
  assert.deepEqual(await queryGet('SELECT price, regular_price, stock FROM product_variants WHERE id = ?;', [variant.id]),
    { price: 400, regular_price: 500, stock: 9 });
  const adminProducts = await getJson('/api/admin/products', login.body.token);
  const adminVariant = adminProducts.flatMap((product) => product.variants).find(({ id }) => id === variant.id);
  assert.equal(adminVariant.stock, 9);
});

async function adminLogin(password = process.env.ADMIN_PASSWORD) {
  const result = await request('/api/admin/login', { username: 'admin', password });
  assert.equal(result.status, 200);
  return result.body.token;
}

async function getJson(url, token) {
  const response = await fetch(baseUrl + url, { headers: token ? { 'x-admin-token': token } : {} });
  assert.equal(response.status, 200);
  return response.json();
}

test('Inactive shoes and belt are hidden at every public entry point', async () => {
  const token = await adminLogin();
  const products = await getJson('/api/admin/products', token);
  const hidden = products.filter(({ slug }) => ['ivory-court-sneakers', 'brown-buckle-belt'].includes(slug));
  assert.equal(hidden.length, 2);

  for (const product of hidden) {
    assert.equal(product.is_active, 0);
    assert.equal((await fetch(baseUrl + '/api/products/' + product.slug)).status, 404);
    const attempt = await checkout([{ variant_id: product.variants[0].id, quantity: 1 }]);
    assert.equal(attempt.status, 400);
    assert.equal(attempt.body.error_key, 'error_unavailable');
  }

  const settings = await getJson('/api/settings');
  assert.equal(settings.categories.some(({ slug }) => slug === 'shoes'), false);
  const hiddenIds = new Set(hidden.map(({ id }) => id));
  assert.ok(Object.values(settings.sets).flat().every((id) => !hiddenIds.has(id)));
});

test('Admin uploads images and manages categories, descriptions, discounts, sizes, and stock', async () => {
  const image = fs.readFileSync(path.join(__dirname, '../public/assets/branding/polo-mart-logo.webp'));
  const upload = (token) => fetch(baseUrl + '/api/admin/images', {
    method: 'POST', headers: { 'Content-Type': 'image/webp', ...(token ? { 'x-admin-token': token } : {}) }, body: image,
  });
  assert.equal((await upload()).status, 401);
  const token = await adminLogin();
  const uploaded = await upload(token);
  assert.equal(uploaded.status, 201);
  const { url } = await uploaded.json();
  const served = await fetch(baseUrl + url);
  assert.equal(served.status, 200);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), image);
  const category = { name_bn: 'ব্যাগ', name_en: 'Bags', slug: 'bags', is_active: true };
  assert.equal((await request('/api/admin/categories', category, 'POST')).status, 401);
  assert.equal((await request('/api/admin/categories', category, 'POST', token)).status, 201);

  const body = {
    name_bn: 'ক্যানভাস ব্যাগ', name_en: 'Canvas Bag', category: category.slug,
    primary_image: url, full_desc_en: 'Canvas with a zip closure.',
    variants: [{ size_label: 'One size', price: 300, regular_price: 450, stock: 1, is_default: true }],
  };
  const created = await request('/api/admin/products', body, 'POST', token);
  assert.equal(created.status, 201);
  const product = await getJson('/api/products/canvas-bag');
  assert.equal(product.full_desc_en, body.full_desc_en);
  assert.equal(product.variants[0].regular_price, 450);
  const variant = product.variants[0];
  const order = await checkout([{ variant_id: variant.id, quantity: 1 }]);
  assert.equal(order.status, 201);

  const stale = await request('/api/admin/products/' + product.id, {
    ...body, variants: [{ ...body.variants[0], id: variant.id, stock: 2, expected_stock: 1 }],
  }, 'PATCH', token);
  assert.equal(stale.status, 409);
  assert.equal((await queryGet('SELECT stock FROM product_variants WHERE id = ?;', [variant.id])).stock, 0);

  const updated = await request('/api/admin/products/' + product.id, {
    ...body, name_en: 'City Bag', variants: [
      { id: variant.id, sku: variant.sku, size_label: 'Small', price: 340, regular_price: 450, is_active: false },
      { size_label: 'Large', price: 375, regular_price: 480, stock: 3, is_default: true },
    ],
  }, 'PATCH', token);
  assert.equal(updated.status, 200);
  assert.equal((await fetch(baseUrl + '/api/products/canvas-bag')).status, 404);
  const renamed = await getJson('/api/products/city-bag');
  assert.deepEqual(renamed.variants.map((v) => [v.size_label, v.price, v.in_stock]), [['Large', 375, true]]);
  const previousOrder = await request('/api/orders/track', { order_code: order.body.order_code, phone: '01700000001' });
  assert.equal(previousOrder.body.items[0].product_name_en, 'Canvas Bag');
  assert.equal(previousOrder.body.items[0].size_label, 'One size');

  const combo = await request('/api/admin/sets/bundle-duo', { product_ids: [product.id] }, 'PATCH', token);
  assert.equal(combo.status, 200);
  assert.deepEqual((await getJson('/api/settings')).sets['bundle-duo'], [product.id]);

  assert.equal((await request('/api/admin/categories/bags', { ...category, is_active: false }, 'PATCH', token)).status, 200);
  assert.equal((await fetch(baseUrl + '/api/products/city-bag')).status, 404);
  assert.equal((await checkout([{ variant_id: renamed.variants[0].id, quantity: 1 }])).status, 400);
});

test('Website settings update the storefront and checkout across repeated initialization', async () => {
  const token = await adminLogin();
  const data = await getJson('/api/admin/website', token);
  const sectionIds = data.settings.sections.map(({ id }) => id);
  assert.equal(sectionIds.includes('looks'), false);
  assert.equal(sectionIds.includes('guide'), false);
  assert.equal(sectionIds.includes('faq'), false);
  assert.ok(sectionIds.indexOf('shop') < sectionIds.indexOf('bundles'));

  const legacySections = [
    { id: 'looks', enabled: true, background: '', alignment: 'original' },
    data.settings.sections.find(({ id }) => id === 'bundles'),
    ...data.settings.sections.filter(({ id }) => id !== 'bundles'),
    { id: 'guide', enabled: true, background: '', alignment: 'original' },
    { id: 'faq', enabled: true, background: '', alignment: 'original' },
  ];
  await queryRun('INSERT OR REPLACE INTO store_settings (key, value) VALUES (?, ?);', ['sections', JSON.stringify(legacySections)]);
  await queryRun('INSERT OR REPLACE INTO store_settings (key, value) VALUES (?, ?);', [
    'copy',
    JSON.stringify({ bn: { guide_title: 'Legacy help', faq_title: 'Legacy FAQ', hero_title_main: 'Saved Bengali title' }, en: { looks_title: 'Legacy looks' } }),
  ]);
  const legacySettings = await getJson('/api/admin/website', token);
  assert.deepEqual(legacySettings.settings.sections.map(({ id }) => id), sectionIds);
  assert.equal(Object.hasOwn(legacySettings.settings.copy.bn, 'guide_title'), false);
  assert.equal(Object.hasOwn(legacySettings.copyDefaults.en, 'looks_title'), false);
  assert.equal(Object.hasOwn(legacySettings.settings.copy.bn, 'faq_title'), false);
  assert.equal(Object.hasOwn(legacySettings.copyDefaults.en, 'faq_title'), false);
  assert.equal(legacySettings.copyDefaults.en.nav_shop, 'Catalogue');
  assert.equal(legacySettings.copyDefaults.en.nav_bundles, 'Combo Deals');
  assert.equal(legacySettings.copyDefaults.en.nav_story, 'Our Outlet');

  const storefront = await (await fetch(baseUrl)).text();
  assert.doesNotMatch(storefront, /id="(?:looks|guide|faq)"|id="nav-(?:looks|guide|faq)"/);
  assert.match(storefront, /id="outlet-address"[\s\S]*?data-store-address/);
  assert.match(storefront, /id="track"/);
  const changes = {
    brand_name_bn: 'POLO mart Test',
    contact_whatsapp: '01700000002',
    theme: { ...data.settings.theme, radius: 20 },
    copy: { bn: { hero_title_main: 'নতুন পোলো কালেকশন' }, en: {} },
    announcement: { enabled: true, interval: 6, slides: [
      { title_bn: 'নতুন অফার', text_bn: 'নতুন পণ্য দেখুন', link: '#shop' },
    ] },
    delivery: { free: true, zones: data.settings.delivery.zones },
  };
  const revision = data.revisions.website;
  assert.equal((await request('/api/admin/website', { changes, revision }, 'PATCH')).status, 401);
  assert.equal((await request('/api/admin/website', { changes, revision }, 'PATCH', token)).status, 200);
  assert.equal((await request('/api/admin/website', { changes, revision }, 'PATCH', token)).status, 409);
  await initDatabase();
  const settings = await getJson('/api/settings');
  assert.equal(settings.contact_whatsapp, '8801700000002');
  assert.equal(settings.copy.bn.hero_title_main, 'নতুন পোলো কালেকশন');
  assert.equal(settings.theme.radius, 20);
  assert.equal(settings.announcement.slides[0].text_bn, 'নতুন পণ্য দেখুন');
  assert.equal(settings.delivery_fee_coxs_bazar, '0');
  assert.match(await (await fetch(baseUrl)).text(), /<title>POLO mart Test/);

  const variant = size('classic-navy-polo', 'S');
  const stockBefore = await queryGet('SELECT stock FROM product_variants WHERE id = ?;', [variant.id]);
  const items = [{ variant_id: variant.id, quantity: 1 }];
  const mismatch = await checkout(items, { expected_total: 720 });
  assert.equal(mismatch.status, 409);
  assert.equal((await queryGet('SELECT stock FROM product_variants WHERE id = ?;', [variant.id])).stock, stockBefore.stock);
  const accepted = await checkout(items, { expected_total: 650 });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.body.delivery_fee, 0);
  assert.match(accepted.body.whatsapp_url, /^https:\/\/wa\.me\/8801700000002\?text=/);
});

test('Payment edits require the current password and keep order labels and account numbers as snapshots', async () => {
  const token = await adminLogin();
  const { settings, revisions } = await getJson('/api/admin/website', token);
  settings.payments.bkash.name_bn = 'বিকাশ মার্চেন্ট';
  settings.payments.bkash.name_en = 'bKash Merchant';
  settings.payments.bkash.number = '01700000003';
  settings.payments.rocket.enabled = false;
  const payments = settings.payments;
  const revision = revisions.payments;
  assert.equal((await request('/api/admin/payments', { payments, revision, password: 'incorrect' }, 'PATCH', token)).status, 403);
  assert.equal((await request('/api/admin/website', { changes: { payments }, revision: revisions.website }, 'PATCH', token)).status, 400);
  assert.equal((await request('/api/admin/payments', { payments, revision, password: 'admin' }, 'PATCH', token)).status, 200);

  const variant = size('classic-navy-polo', 'L');
  const items = [{ variant_id: variant.id, quantity: 1 }];
  const disabled = await checkout(items, { payment_method: 'rocket' });
  assert.equal(disabled.status, 400);
  assert.equal(disabled.body.error_key, 'error_payment');

  const result = await checkout(items, { payment_method: 'bkash' });
  assert.equal(result.status, 201);
  const order = result.body;
  assert.equal(order.payment_number, '01700000003');
  assert.equal(order.payment_name_bn, 'বিকাশ মার্চেন্ট');
  assert.equal(order.payment_status, 'pending_verification');

  payments.bkash.name_bn = 'নতুন নাম';
  payments.bkash.number = '01700000004';
  assert.equal((await request('/api/admin/payments', { payments, revision: revision + 1, password: 'admin' }, 'PATCH', token)).status, 200);
  const stored = await queryGet('SELECT payment_name_bn, payment_number FROM orders WHERE id = ?;', [order.order_id]);
  assert.deepEqual(stored, { payment_name_bn: 'বিকাশ মার্চেন্ট', payment_number: '01700000003' });
});

test('Payment logos are served and admin can download orders as an Excel workbook', async () => {
  for (const name of ['bkash.svg', 'rocket.svg']) {
    const res = await fetch(`${baseUrl}/assets/payments/${name}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^image\/svg\+xml/);
    assert.match(await res.text(), /<svg[\s\S]*<\/svg>/);
  }
  const nagad = await fetch(`${baseUrl}/assets/payments/nagad.png`);
  assert.equal(nagad.status, 200);
  assert.equal(nagad.headers.get('content-type'), 'image/png');

  assert.equal((await fetch(`${baseUrl}/api/admin/orders/export.xlsx`)).status, 401);
  const token = await adminLogin();
  const response = await fetch(`${baseUrl}/api/admin/orders/export.xlsx`, {
    headers: { 'x-admin-token': token },
  });
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get('content-type'),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  assert.match(response.headers.get('content-disposition'), /attachment; filename="polo-mart-orders-\d{4}-\d{2}-\d{2}\.xlsx"/);

  const zip = Buffer.from(await response.arrayBuffer());
  assert.equal(zip.readUInt32LE(0), 0x04034b50);

  const zlib = require('node:zlib');
  const files = new Map();
  let offset = 0;
  while (offset + 4 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const compressedSize = zip.readUInt32LE(offset + 18);
    const nameLen = zip.readUInt16LE(offset + 26);
    const extraLen = zip.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const entryName = zip.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const data = zlib.inflateRawSync(zip.subarray(dataStart, dataStart + compressedSize)).toString('utf8');
    files.set(entryName, data);
    offset = dataStart + compressedSize;
  }

  assert.ok(files.has('[Content_Types].xml'));
  assert.ok(files.has('xl/workbook.xml'));
  assert.ok(files.has('xl/worksheets/sheet1.xml'));
  assert.ok(files.has('xl/worksheets/sheet2.xml'));
  const sheet1 = files.get('xl/worksheets/sheet1.xml');
  assert.match(sheet1, /Order Code/);
  assert.match(sheet1, /01700000001/);
  assert.match(sheet1, /বিকাশ মার্চেন্ট/);

  const emptyFiltered = await fetch(`${baseUrl}/api/admin/orders/export.xlsx?status=delivered`, {
    headers: { 'x-admin-token': token },
  });
  assert.equal(emptyFiltered.status, 200);
});

test('Admin password changes invalidate earlier sessions', async () => {
  const token = await adminLogin();
  const password = randomBytes(16).toString('hex');
  const result = await request('/api/admin/password', { password: 'admin', new_password: password }, 'POST', token);
  assert.equal(result.status, 200);
  const old = await fetch(baseUrl + '/api/admin/me', { headers: { 'x-admin-token': token } });
  assert.equal(old.status, 401);
  await adminLogin(password);
});

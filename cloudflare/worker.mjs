import crypto from 'node:crypto';
import storeModule from '../server/store.js';
import validationModule from '../server/validation.js';
import workbookModule from '../server/xlsx.js';

const { randomBytes } = crypto;
const {
  readStore,
  storeText,
  saveSetting,
  copyDefaults,
  themeDefaults,
  sectionDefaults,
  mediaDefaults,
  paymentDefaults,
  brandSettings,
} = storeModule;
const { InputError, record, string, integer, flag, slug, imageUrl, phone, webLink } = validationModule;
const { buildWorkbook } = workbookModule;

const COOKIE_NAME = 'polo_mart_admin_session';
const SESSION_SECONDS = 24 * 60 * 60;
const MAX_UPLOAD_BYTES = 1_500_000;
const PASSWORD_HASH_ITERATIONS = 100_000;
const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_ATTEMPT_WINDOW = 15 * 60 * 1000;
const IMAGE_TYPES = {
  'image/png': {
    extension: 'png',
    valid: (data) => data.length >= 24 && data[0] === 137 && data[1] === 80 && data[2] === 78 &&
      data[3] === 71 && data[4] === 13 && data[5] === 10 && data[6] === 26 && data[7] === 10 &&
      new TextDecoder().decode(data.subarray(12, 16)) === 'IHDR',
  },
  'image/jpeg': {
    extension: 'jpg',
    valid: (data) => data.length >= 3 && data[0] === 255 && data[1] === 216 && data[2] === 255,
  },
  'image/webp': {
    extension: 'webp',
    valid: (data) => data.length >= 24 && new TextDecoder().decode(data.subarray(0, 4)) === 'RIFF' &&
      new TextDecoder().decode(data.subarray(8, 12)) === 'WEBP',
  },
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

function db(env) {
  if (!env.DB) throw new Error('D1 binding DB is not configured.');
  return env.DB;
}

async function queryGet(env, sql, params = []) {
  return db(env).prepare(sql).bind(...params).first();
}

async function queryAll(env, sql, params = []) {
  const result = await db(env).prepare(sql).bind(...params).all();
  return result.results;
}

async function queryRun(env, sql, params = []) {
  const result = await db(env).prepare(sql).bind(...params).run();
  return { lastID: result.meta.last_row_id, changes: result.meta.changes };
}

async function queryBatch(env, statements) {
  return db(env).batch(statements.map(([sql, params = []]) => db(env).prepare(sql).bind(...params)));
}

function cookieValue(request, name) {
  const cookies = request.headers.get('Cookie') || '';
  for (const part of cookies.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return '';
}

function sessionCookie(token, maxAge = SESSION_SECONDS) {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

function randomToken() {
  return randomBytes(32).toString('hex');
}

function validCredential(password) {
  return typeof password === 'string' && password.length > 0 && password.length <= 128;
}

function hexBytes(value) {
  return Uint8Array.from(value.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
}

async function hashPassword(password, salt) {
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await globalThis.crypto.subtle.deriveBits({
    name: 'PBKDF2',
    salt: hexBytes(salt),
    iterations: PASSWORD_HASH_ITERATIONS,
    hash: 'SHA-256',
  }, key, 256);
  const hash = Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `pbkdf2-sha256$${PASSWORD_HASH_ITERATIONS}$${hash}`;
}

async function verifyPassword(password, storedHash, salt) {
  const match = /^pbkdf2-sha256\$(\d+)\$([0-9a-f]{64})$/.exec(storedHash || '');
  if (!match || !/^[0-9a-f]{32}$/i.test(salt || '')) return false;
  const iterations = Number(match[1]);
  if (!Number.isSafeInteger(iterations) || iterations < 10_000 || iterations > 500_000) return false;
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await globalThis.crypto.subtle.deriveBits({
    name: 'PBKDF2',
    salt: hexBytes(salt),
    iterations,
    hash: 'SHA-256',
  }, key, 256);
  const candidate = new Uint8Array(bits);
  const expected = hexBytes(match[2]);
  let difference = candidate.length ^ expected.length;
  for (let index = 0; index < Math.min(candidate.length, expected.length); index += 1) {
    difference |= candidate[index] ^ expected[index];
  }
  return difference === 0;
}

async function getAdminUser(env) {
  let user = await queryGet(env, "SELECT * FROM admin_users WHERE username = 'admin';");
  if (user && /^pbkdf2-sha256\$\d+\$[0-9a-f]{64}$/.test(user.password_hash) &&
      /^[0-9a-f]{32}$/i.test(user.salt)) return user;
  const password = env.ADMIN_PASSWORD;
  if (!validCredential(password) || password.length < 12) {
    throw new InputError('Admin password is not configured. Set the ADMIN_PASSWORD Worker secret.', 503);
  }
  const salt = randomBytes(16).toString('hex');
  const passwordHash = await hashPassword(password, salt);
  if (user) {
    await queryRun(env, `
      UPDATE admin_users SET password_hash = ?, salt = ?, role = 'superadmin' WHERE id = ?
    `, [passwordHash, salt, user.id]);
  } else {
    await queryRun(env, `
      INSERT OR IGNORE INTO admin_users (username, password_hash, salt, full_name, role)
      VALUES ('admin', ?, ?, 'POLO mart Administrator', 'superadmin')
    `, [passwordHash, salt]);
  }
  user = await queryGet(env, "SELECT * FROM admin_users WHERE username = 'admin';");
  if (!user) throw new Error('Could not provision the admin account.');
  return user;
}

async function enforceLoginLimit(env, ipAddress) {
  const attempt = await queryGet(env, `
    SELECT count, expires_at FROM login_attempts WHERE ip_address = ?
  `, [ipAddress]);
  if (attempt && attempt.count >= LOGIN_ATTEMPT_LIMIT && attempt.expires_at > Date.now()) {
    throw new InputError('Too many login attempts. Try again later.', 429);
  }
}

async function recordFailedLogin(env, ipAddress) {
  const now = Date.now();
  await queryRun(env, `
    INSERT INTO login_attempts (ip_address, count, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(ip_address) DO UPDATE SET
      count = CASE WHEN login_attempts.expires_at <= ? THEN 1 ELSE login_attempts.count + 1 END,
      expires_at = ?;
  `, [ipAddress, now + LOGIN_ATTEMPT_WINDOW, now, now + LOGIN_ATTEMPT_WINDOW]);
}

async function verifyCurrentPassword(env, admin, password) {
  const user = await queryGet(env, 'SELECT * FROM admin_users WHERE id = ?;', [admin.user_id]);
  if (!user || !validCredential(password) ||
      !(await verifyPassword(password, user.password_hash, user.salt))) {
    throw new InputError('The current password is incorrect.', 403);
  }
  return user;
}

async function requireAdmin(request, env) {
  const token = cookieValue(request, COOKIE_NAME) || request.headers.get('x-admin-token');
  if (!token) throw new InputError('Admin session required.', 401);
  const session = await queryGet(env, `
    SELECT s.user_id, s.username, s.role, s.expires_at
    FROM admin_sessions s
    WHERE s.token = ? AND s.expires_at > ?;
  `, [token, Date.now()]);
  if (!session) throw new InputError('Admin session expired. Continue to sign in again.', 401);
  return { ...session, token };
}

async function readStoreFor(env, includeRevisions = false) {
  return readStore((sql, params = []) => queryAll(env, sql, params), includeRevisions);
}

async function audit(env, admin, request, action, details) {
  await queryRun(env, `
    INSERT INTO audit_logs (admin_username, action, details, ip_address) VALUES (?, ?, ?, ?);
  `, [admin.username, action, details, request.headers.get('CF-Connecting-IP') || '']);
}

function groupProducts(products, variants) {
  const byProduct = new Map();
  for (const variant of variants) {
    if (!byProduct.has(variant.product_id)) byProduct.set(variant.product_id, []);
    byProduct.get(variant.product_id).push(variant);
  }
  return products.map((product) => ({
    ...product,
    gallery_images: JSON.parse(product.gallery_images || '[]'),
    variants: byProduct.get(product.id) || [],
  }));
}

function publicProduct(product) {
  return {
    ...product,
    variants: product.variants.map(({ stock, ...variant }) => ({ ...variant, in_stock: stock > 0 })),
  };
}

async function listProducts(env, activeOnly) {
  const filter = activeOnly ? 'WHERE p.is_active = 1 AND c.is_active = 1' : '';
  const products = await queryAll(env, `
    SELECT p.* FROM products p
    JOIN categories c ON c.slug = p.category
    ${filter}
    ORDER BY p.is_featured DESC, p.sort_order, p.id;
  `);
  const variants = await queryAll(env, `
    SELECT * FROM product_variants ${activeOnly ? 'WHERE is_active = 1' : ''} ORDER BY sort_order, id;
  `);
  return groupProducts(products, variants);
}

async function listCategories(env, activeOnly = false) {
  return queryAll(env, `
    SELECT * FROM categories ${activeOnly ? 'WHERE is_active = 1' : ''} ORDER BY sort_order, slug;
  `);
}

async function sendStorefront(request, env) {
  const url = new URL(request.url);
  const assetUrl = new URL('/index.html', url.origin);
  const assetResponse = await env.ASSETS.fetch(new Request(assetUrl, request));
  if (!assetResponse.ok) return assetResponse;
  const html = await assetResponse.text();
  const settings = await readStoreFor(env);
  const metadata = {
    meta_description: storeText(settings, 'bn', 'meta_description'),
    meta_keywords: storeText(settings, 'bn', 'meta_keywords'),
    meta_social_title: storeText(settings, 'bn', 'meta_social_title'),
    logo: settings.logo,
  };
  const escaped = (value) => String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  const output = html
    .replace(/<title>[^<]*<\/title>/, () => '<title>' + escaped(storeText(settings, 'bn', 'meta_title')) + '</title>')
    .replace(/data-meta="(\w+)" (content|href)="[^"]*"/g, (tag, key, attr) =>
      Object.hasOwn(metadata, key) ? `data-meta="${key}" ${attr}="${escaped(metadata[key])}"` : tag);
  return new Response(output, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function normalizePhone(value) {
  const clean = typeof value === 'string' ? value.replace(/[\s\-+]/g, '') : '';
  return clean.startsWith('8801') ? clean.slice(2) : clean;
}

async function requestJson(request, maxBytes = 256 * 1024) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > maxBytes) throw new InputError('This upload or request is too large.', 413);
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) throw new InputError('This upload or request is too large.', 413);
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new InputError('Invalid request data.', 400);
  }
}

async function requestBytes(request, maxBytes) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > maxBytes) throw new InputError('This upload or request is too large.', 413);
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxBytes) {
      await reader.cancel();
      throw new InputError('This upload or request is too large.', 413);
    }
    chunks.push(value);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

async function publicApi(request, env, pathname) {
  if (request.method === 'GET' && pathname === '/api/products') {
    return json((await listProducts(env, true)).map(publicProduct));
  }
  if (request.method === 'GET' && pathname.startsWith('/api/products/')) {
    const slugValue = decodeURIComponent(pathname.slice('/api/products/'.length));
    const product = await queryGet(env, `
      SELECT p.* FROM products p JOIN categories c ON c.slug = p.category
      WHERE p.slug = ? AND p.is_active = 1 AND c.is_active = 1;
    `, [slugValue]);
    if (!product) return json({ error: 'Product not found' }, 404);
    const variants = await queryAll(env,
      'SELECT * FROM product_variants WHERE product_id = ? AND is_active = 1 ORDER BY sort_order, id;',
      [product.id]);
    return json(publicProduct(groupProducts([product], variants)[0]));
  }
  if (request.method === 'GET' && pathname === '/api/settings') {
    const settings = await readStoreFor(env);
    settings.categories = await listCategories(env, true);
    return json(settings);
  }
  if (request.method === 'POST' && pathname === '/api/checkout') {
    return checkout(request, env);
  }
  if (request.method === 'POST' && pathname === '/api/orders/track') {
    return trackOrder(request, env);
  }
  return null;
}

async function checkout(request, env) {
  const body = await requestJson(request);
  const {
    customer_name, customer_phone, customer_email, delivery_address, delivery_zone,
    payment_method, order_notes, items, expected_total, lang,
  } = body;
  const language = lang === 'en' ? 'en' : 'bn';
  const invalid = (key) => json({
    error_key: key,
    error: storeText({ copy: {} }, language, key),
  }, 400);

  if (typeof customer_name !== 'string' || customer_name.trim().length < 2) return invalid('error_name');
  const cleanPhone = typeof customer_phone === 'string' ? customer_phone.replace(/[\s\-+]/g, '') : '';
  if (!/^(?:8801|01)[3-9]\d{8}$/.test(cleanPhone)) return invalid('error_phone');
  const normalizedPhone = normalizePhone(cleanPhone);
  if (typeof delivery_address !== 'string' || delivery_address.trim().length < 5) return invalid('error_address');
  if (!Array.isArray(items) || items.length === 0) return invalid('cart_empty');

  const quantities = new Map();
  for (const item of items) {
    const variantId = Number(item?.variant_id);
    const itemQuantity = Number(item?.quantity);
    const quantity = itemQuantity + (quantities.get(variantId) || 0);
    if (!Number.isSafeInteger(variantId) || variantId <= 0 ||
        !Number.isSafeInteger(itemQuantity) || itemQuantity <= 0 || !Number.isSafeInteger(quantity)) {
      return invalid('error_size');
    }
    quantities.set(variantId, quantity);
  }

  const name = customer_name.trim();
  const address = delivery_address.trim();
  const email = typeof customer_email === 'string' ? customer_email.trim() : null;
  const notes = typeof order_notes === 'string' ? order_notes.trim() : null;
  const payment = payment_method ?? 'cod';
  const store = await readStoreFor(env);
  const fail = (key, params = {}) => ({
    error: storeText(store, language, key, params), error_key: key, params,
  });
  const zone = store.delivery.zones.find(({ id, enabled }) => enabled && id === delivery_zone);
  if (!zone) return json(fail('error_zone'), 400);
  const method = Object.hasOwn(store.payments, payment) ? store.payments[payment] : null;
  if (!method?.enabled) return json(fail('error_payment'), 400);
  const deliveryFee = store.delivery.free ? 0 : zone.fee;

  const orderItems = [];
  for (const [variantId, quantity] of quantities) {
    const variant = await queryGet(env, `
      SELECT v.*, p.name_bn, p.name_en
      FROM product_variants v
      JOIN products p ON v.product_id = p.id
      JOIN categories c ON p.category = c.slug
      WHERE v.id = ? AND v.is_active = 1 AND p.is_active = 1 AND c.is_active = 1;
    `, [variantId]);
    if (!variant) return json(fail('error_unavailable'), 400);
    if (variant.stock < quantity) {
      return json(fail('error_stock', { item: `${variant['name_' + language]} (${variant.size_label})` }), 400);
    }
    orderItems.push({ ...variant, quantity, lineTotal: variant.price * quantity });
  }

  const subtotal = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);
  const total = subtotal + deliveryFee;
  if (expected_total !== undefined && expected_total !== total) {
    return json({
      error: 'The price or delivery fee changed. Review the current total and try again.',
      error_key: 'checkout_total_changed',
      conflict: true,
    }, 409);
  }

  const code = `PM-${new Date().getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
  const ids = orderItems.map(({ id }) => id);
  const stockCase = `CASE v.id ${orderItems.map(() => 'WHEN ? THEN ?').join(' ')} ELSE 0 END`;
  const stockParams = orderItems.flatMap(({ id, quantity }) => [id, quantity]);
  const inClause = ids.map(() => '?').join(', ');
  const countSql = `
    SELECT COUNT(*) FROM product_variants v
    JOIN products p ON p.id = v.product_id
    JOIN categories c ON c.slug = p.category
    WHERE v.id IN (${inClause})
      AND v.is_active = 1 AND p.is_active = 1 AND c.is_active = 1
      AND v.stock >= ${stockCase}
  `;
  const countParams = [...ids, ...stockParams];
  const statements = [[`
    INSERT INTO orders (
      order_code, customer_name, customer_phone, customer_email,
      delivery_address, delivery_zone, delivery_fee, subtotal, total_amount,
      payment_method, payment_status, order_status, order_notes,
      payment_name_bn, payment_name_en, payment_number, zone_name_bn, zone_name_en
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?
    WHERE (${countSql}) = ?;
  `, [
    code, name, normalizedPhone, email, address, delivery_zone, deliveryFee, subtotal, total, payment,
    payment === 'cod' ? 'unpaid' : 'pending_verification', notes, method.name_bn, method.name_en,
    method.number || null, zone.name_bn, zone.name_en, ...countParams, orderItems.length,
  ]]];

  for (const item of orderItems) {
    statements.push([`
      INSERT INTO order_items (
        order_id, product_id, variant_id, product_name_bn, product_name_en,
        size_label, unit_price, quantity, total_price
      )
      SELECT (SELECT id FROM orders WHERE order_code = ?), ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM orders WHERE order_code = ?);
    `, [code, item.product_id, item.id, item.name_bn, item.name_en, item.size_label,
      item.price, item.quantity, item.lineTotal, code]]);
    statements.push([`
      UPDATE product_variants SET stock = stock - ?
      WHERE id = ? AND EXISTS (SELECT 1 FROM orders WHERE order_code = ?);
    `, [item.quantity, item.id, code]]);
    statements.push([`
      INSERT INTO inventory_movements (variant_id, change_type, quantity, previous_stock, new_stock, reason)
      SELECT id, 'order_placed', ?, stock + ?, stock, ?
      FROM product_variants
      WHERE id = ? AND EXISTS (SELECT 1 FROM orders WHERE order_code = ?);
    `, [-item.quantity, item.quantity, `Customer order ${code}`, item.id, code]]);
  }
  statements.push([`
    INSERT INTO customers (name, phone, email, address, delivery_zone)
    SELECT ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM orders WHERE order_code = ?)
    ON CONFLICT(phone) DO UPDATE SET
      name = excluded.name,
      email = coalesce(excluded.email, customers.email),
      address = excluded.address,
      delivery_zone = excluded.delivery_zone;
  `, [name, normalizedPhone, email, address, delivery_zone, code]]);
  statements.push([`
    INSERT INTO order_status_history (order_id, previous_status, new_status, comment, created_by)
    SELECT id, NULL, 'pending', 'Order placed by customer via website', 'customer'
    FROM orders WHERE order_code = ?;
  `, [code]]);

  const itemSummaries = orderItems
    .map((item) => `• ${item.name_bn} (${item.size_label}) × ${item.quantity} = ৳${item.lineTotal}`)
    .join('\n');
  const whatsappText = [
    `*${store.brand_name_bn} — নতুন অর্ডার*`,
    `অর্ডার কোড: *${code}*`,
    `ক্রেতার নাম: ${name}`,
    `মোবাইল: ${normalizedPhone}`,
    `ঠিকানা: ${address} (${zone.name_bn})`,
    '',
    itemSummaries,
    '',
    `পণ্যের মূল্য: ৳${subtotal}`,
    `ডেলিভারি চার্জ: ৳${deliveryFee}`,
    `*সর্বমোট: ৳${total}*`,
    `পেমেন্ট মাধ্যম: ${method.name_bn}`,
    ...(payment === 'cod' ? [] : ['ট্রানজেকশন আইডি: ']),
  ].join('\n');
  statements.push([`
    INSERT INTO notifications (order_id, channel, status, recipient, payload)
    SELECT id, 'whatsapp_manual', 'prepared', ?, ?
    FROM orders WHERE order_code = ?;
  `, [store.contact_whatsapp, whatsappText, code]]);

  const results = await queryBatch(env, statements);
  if (results[0].meta.changes !== 1) {
    const stock = await queryAll(env, `
      SELECT v.id, v.stock, v.is_active AS variant_active, p.is_active AS product_active, c.is_active AS category_active
      FROM product_variants v JOIN products p ON p.id = v.product_id
      JOIN categories c ON c.slug = p.category WHERE v.id IN (${inClause});
    `, ids);
    if (stock.length !== orderItems.length) return json(fail('error_unavailable'), 400);
    const unavailable = stock.find((variant) => !variant.variant_active || !variant.product_active || !variant.category_active);
    if (unavailable) return json(fail('error_unavailable'), 400);
    const short = stock.find((variant) =>
      variant.stock < orderItems.find((item) => item.id === variant.id).quantity);
    if (!short) return json(fail('error_unavailable'), 400);
    const failedItem = orderItems.find((item) => item.id === short.id);
    return json(fail('error_stock', { item: `${failedItem.name_bn} (${failedItem.size_label})` }), 400);
  }

  const order = await queryGet(env, 'SELECT id FROM orders WHERE order_code = ?;', [code]);
  const encodedMessage = encodeURIComponent(whatsappText);
  return json({
    success: true,
    order_code: code,
    order_id: order.id,
    customer_name: name,
    customer_phone: normalizedPhone,
    subtotal,
    delivery_fee: deliveryFee,
    delivery_zone,
    total_amount: total,
    payment_method: payment,
    payment_status: payment === 'cod' ? 'unpaid' : 'pending_verification',
    order_status: 'pending',
    whatsapp_text: encodedMessage,
    whatsapp_url: `https://wa.me/${store.contact_whatsapp}?text=${encodedMessage}`,
    payment_name_bn: method.name_bn,
    payment_name_en: method.name_en,
    zone_name_bn: zone.name_bn,
    zone_name_en: zone.name_en,
    ...(payment === 'cod' ? {} : { payment_number: method.number }),
  }, 201);
}

async function trackOrder(request, env) {
  const body = await requestJson(request);
  const { order_code, phone: phoneValue, lang } = body;
  const language = lang === 'en' ? 'en' : 'bn';
  if (typeof order_code !== 'string' || !order_code.trim() ||
      typeof phoneValue !== 'string' || !phoneValue.trim()) {
    return json({
      error_key: 'error_track_fields',
      error: storeText({ copy: {} }, language, 'error_track_fields'),
    }, 400);
  }
  const order = await queryGet(env, `
    SELECT * FROM orders WHERE UPPER(order_code) = UPPER(?) AND customer_phone = ?;
  `, [order_code.trim(), normalizePhone(phoneValue)]);
  if (!order) {
    return json({
      error_key: 'error_track_missing',
      error: storeText({ copy: {} }, language, 'error_track_missing'),
    }, 404);
  }
  const [items, history] = await Promise.all([
    queryAll(env, 'SELECT * FROM order_items WHERE order_id = ?;', [order.id]),
    queryAll(env, 'SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC;', [order.id]),
  ]);
  return json({
    order_code: order.order_code,
    customer_name: order.customer_name,
    delivery_address: order.delivery_address,
    delivery_zone: order.delivery_zone,
    delivery_fee: order.delivery_fee,
    subtotal: order.subtotal,
    total_amount: order.total_amount,
    payment_method: order.payment_method,
    payment_name_bn: order.payment_name_bn,
    payment_name_en: order.payment_name_en,
    zone_name_bn: order.zone_name_bn,
    zone_name_en: order.zone_name_en,
    payment_status: order.payment_status,
    order_status: order.order_status,
    created_at: order.created_at,
    items,
    history,
  });
}

const categoryCode = (value) => slug(value, 'category code', /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/);

function productInput(body) {
  const input = record(body, 'Product');
  const name_en = string(input.name_en, 'English product name');
  const name_bn = string(input.name_bn || name_en, 'Bengali product name');
  const short_desc_en = string(input.short_desc_en ?? '', 'English short description', 400, false);
  const short_desc_bn = string(input.short_desc_bn || short_desc_en, 'Bengali short description', 400, false);
  const full_desc_en = string(input.full_desc_en ?? '', 'English product details', 4000, false);
  const full_desc_bn = string(input.full_desc_bn || full_desc_en, 'Bengali product details', 4000, false);
  const gallery = input.gallery_images ?? [];
  if (!Array.isArray(gallery) || gallery.length > 8) throw new InputError('Add up to eight gallery images.');
  return {
    slug: slug(input.slug || name_en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
      `product-${randomBytes(3).toString('hex')}`, 'product URL slug'),
    name_bn, name_en,
    category: categoryCode(input.category),
    short_desc_bn, short_desc_en, full_desc_bn, full_desc_en,
    primary_image: imageUrl(input.primary_image, 'main image', true),
    lifestyle_image: imageUrl(input.lifestyle_image ?? '', 'lifestyle image') || null,
    gallery_images: JSON.stringify([...new Set(gallery.filter(Boolean).map((value) => imageUrl(value, 'gallery image', true)))]),
    badge: string(input.badge ?? '', 'product badge', 60, false) || null,
    is_featured: Number(flag(input.is_featured ?? false, 'Featured')),
    is_active: Number(flag(input.is_active ?? true, 'Visible')),
    sort_order: integer(input.sort_order ?? 0, 'Product position', 0, 9999),
  };
}

function sizeInput(input, current) {
  const variant = record(input, 'Size');
  const size = { ...current };
  if (variant.size_label !== undefined || !current) size.size_label = string(variant.size_label, 'size name', 45);
  if (variant.price !== undefined || !current) size.price = integer(variant.price, 'Selling price', 1);
  if (variant.regular_price !== undefined || !current) {
    size.regular_price = variant.regular_price == null || variant.regular_price === ''
      ? null : integer(variant.regular_price, 'Regular price', 1);
  }
  if (variant.stock !== undefined || !current) size.stock = integer(variant.stock ?? 0, 'Stock');
  if (variant.sort_order !== undefined || !current) size.sort_order = integer(variant.sort_order ?? 0, 'Size position', 0, 9999);
  if (variant.sku !== undefined || !current) {
    size.sku = string(variant.sku ?? '', 'SKU', 65, false) ||
      current?.sku || `PM-${randomBytes(6).toString('hex').toUpperCase()}`;
  }
  if (variant.is_active !== undefined || !current) size.is_active = Number(flag(variant.is_active ?? true, 'Size visibility'));
  if (variant.is_default !== undefined || !current) size.is_default = Number(flag(variant.is_default ?? false, 'Default size'));
  if (current && variant.stock !== undefined && variant.expected_stock !== undefined &&
      current.stock !== integer(variant.expected_stock, 'Previous stock')) {
    throw new InputError(`Stock for ${current.size_label} changed to ${current.stock}. Reload the product before changing that stock.`, 409);
  }
  if (!size.is_active) size.is_default = 0;
  return size;
}

function validateSizes(sizes) {
  const active = sizes.filter((size) => size.is_active);
  if (new Set(active.map((size) => size.size_label.toLowerCase())).size !== active.length) {
    throw new InputError('Size names must be unique among the visible sizes of a product.');
  }
  if (active.filter((size) => size.is_default).length > 1) throw new InputError('Select one default size.');
}

function stockAuditStatement(id, before, size, username) {
  if (before && before.stock === size.stock) return null;
  const oldStock = before?.stock ?? 0;
  return [`
    INSERT INTO inventory_movements (variant_id, change_type, quantity, previous_stock, new_stock, reason)
    SELECT id, 'admin_adjustment', ?, ?, ?, ?
    FROM product_variants WHERE ${before ? 'id = ?' : 'sku = ?'};
  `, [size.stock - oldStock, oldStock, size.stock, `Stock adjustment by admin ${username}`, id]];
}

async function saveProduct(env, request, admin, productId, body) {
  const product = productInput(body);
  const inputVariants = body.variants;
  if (!Array.isArray(inputVariants) || inputVariants.length > 100) throw new InputError('Supply up to 100 sizes.');
  if (!await queryGet(env, 'SELECT slug FROM categories WHERE slug = ?;', [product.category])) {
    throw new InputError('Choose an existing category.');
  }
  if (productId && !await queryGet(env, 'SELECT id FROM products WHERE id = ?;', [productId])) {
    throw new InputError('Product not found.', 404);
  }

  const current = productId
    ? await queryAll(env, 'SELECT * FROM product_variants WHERE product_id = ?;', [productId])
    : [];
  const byId = new Map(current.map((variant) => [variant.id, variant]));
  const edited = new Set();
  const updates = inputVariants.map((input, index) => {
    const variant = record(input, 'Size');
    const sizeId = variant.id ? integer(variant.id, 'Size ID', 1, Number.MAX_SAFE_INTEGER) : null;
    const before = byId.get(sizeId);
    if (sizeId && (!before || edited.has(sizeId))) throw new InputError('A selected size does not belong to this product.');
    if (sizeId) edited.add(sizeId);
    return { before, size: sizeInput({ ...variant, sort_order: variant.sort_order ?? index }, before) };
  });
  for (const before of current.filter((variant) => !edited.has(variant.id))) {
    updates.push({ before, size: { ...before, is_active: 0, is_default: 0 } });
  }
  validateSizes(updates.map(({ size }) => size));
  if (product.is_active && !updates.some(({ size }) => size.is_active)) {
    throw new InputError('Add one visible size to publish the product. Use One size for items with no size options.');
  }

  const statements = [];
  const productFields = Object.keys(product);
  if (productId) {
    statements.push([`
      UPDATE products SET ${productFields.map((field) => `${field} = ?`).join(', ')} WHERE id = ?;
    `, [...Object.values(product), productId]]);
  } else {
    statements.push([`
      INSERT INTO products (${productFields.join(', ')}) VALUES (${productFields.map(() => '?').join(', ')});
    `, Object.values(product)]);
  }

  for (const { before, size } of updates) {
    const values = [size.size_label, size.sort_order, size.price, size.regular_price, size.stock,
      size.sku, size.is_default, size.is_active];
    if (before) {
      statements.push([`
        UPDATE product_variants
        SET size_label = ?, sort_order = ?, price = ?, regular_price = ?, stock = ?, sku = ?, is_default = ?, is_active = ?
        WHERE id = ?;
      `, [...values, before.id]]);
      const movement = stockAuditStatement(before.id, before, size, admin.username);
      if (movement) statements.push(movement);
    } else {
      statements.push([`
        INSERT INTO product_variants (size_label, sort_order, price, regular_price, stock, sku, is_default, is_active, product_id)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, id FROM products WHERE slug = ?;
      `, [...values, product.slug]]);
      const movement = stockAuditStatement(size.sku, null, size, admin.username);
      if (movement) statements.push(movement);
    }
  }
  statements.push([`
    INSERT INTO audit_logs (admin_username, action, details, ip_address)
    VALUES (?, 'save_product', ?, ?);
  `, [admin.username, `Product ${productId || product.slug} (${product.slug})`,
    request.headers.get('CF-Connecting-IP') || '']]);
  await queryBatch(env, statements);
  const saved = await queryGet(env, 'SELECT id FROM products WHERE slug = ?;', [product.slug]);
  return saved.id;
}

async function saveCategory(env, request, admin, code, body) {
  const input = record(body, 'Category');
  const name_en = string(input.name_en, 'English category name', 90);
  const name_bn = string(input.name_bn || name_en, 'Bengali category name', 90);
  const order = integer(input.sort_order ?? 0, 'Category position', 0, 9999);
  const active = Number(flag(input.is_active ?? true, 'Category visibility'));
  const key = categoryCode(code || input.slug || name_en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
    `category-${randomBytes(3).toString('hex')}`);
  const result = code
    ? await queryRun(env, 'UPDATE categories SET name_bn = ?, name_en = ?, sort_order = ?, is_active = ? WHERE slug = ?;',
      [name_bn, name_en, order, active, key])
    : await queryRun(env, 'INSERT INTO categories (name_bn, name_en, sort_order, is_active, slug) VALUES (?, ?, ?, ?, ?);',
      [name_bn, name_en, order, active, key]);
  if (!result.changes) throw new InputError('Category not found.', 404);
  await audit(env, admin, request, 'save_category', key);
  return key;
}

async function saveVariant(env, request, admin, variantId, body) {
  const before = await queryGet(env, 'SELECT * FROM product_variants WHERE id = ?;', [variantId]);
  if (!before) throw new InputError('Variant not found.', 404);
  const size = sizeInput(body, before);
  const others = await queryAll(env,
    'SELECT * FROM product_variants WHERE product_id = ? AND id != ?;', [before.product_id, before.id]);
  validateSizes([...others, size]);
  const values = [size.size_label, size.sort_order, size.price, size.regular_price, size.stock,
    size.sku, size.is_default, size.is_active];
  const statements = [];
  if (body.is_default !== undefined && size.is_default) {
    statements.push([
      'UPDATE product_variants SET is_default = 0 WHERE product_id = ? AND id != ?;',
      [before.product_id, before.id],
    ]);
  }
  statements.push([`
    UPDATE product_variants
    SET size_label = ?, sort_order = ?, price = ?, regular_price = ?, stock = ?, sku = ?, is_default = ?, is_active = ?
    WHERE id = ?;
  `, [...values, before.id]]);
  const movement = stockAuditStatement(before.id, before, size, admin.username);
  if (movement) statements.push(movement);
  statements.push([`
    INSERT INTO audit_logs (admin_username, action, details, ip_address)
    VALUES (?, 'update_variant', ?, ?);
  `, [admin.username, size.sku, request.headers.get('CF-Connecting-IP') || '']]);
  await queryBatch(env, statements);
}

async function saveSet(env, request, admin, key, body) {
  const setDefaults = {
    'bundle-duo': true, 'bundle-daily': true, 'bundle-complete': true,
    'look-smart': true, 'look-weekend': true, 'look-city': true,
  };
  if (!Object.hasOwn(setDefaults, key)) throw new InputError('Set not found.', 404);
  const { product_ids } = record(body, 'Set');
  if (!Array.isArray(product_ids) || product_ids.length > 12) throw new InputError('Choose up to 12 products.');
  const ids = [...new Set(product_ids.map((id) => integer(id, 'Product ID', 1, Number.MAX_SAFE_INTEGER)))];
  for (const id of ids) {
    if (!await queryGet(env, 'SELECT id FROM products WHERE id = ?;', [id])) throw new InputError('Select existing products.');
  }
  const store = await readStoreFor(env);
  await saveSetting((sql, params) => queryRun(env, sql, params), 'catalog_sets', { ...store.sets, [key]: ids });
  await audit(env, admin, request, 'save_catalogue_set', key);
}

async function catalogueApi(request, env, pathname, admin, body) {
  if (request.method === 'GET' && pathname === '/api/admin/categories') return json(await listCategories(env));
  if (request.method === 'POST' && pathname === '/api/admin/categories') {
    return json({ slug: await saveCategory(env, request, admin, '', body) }, 201);
  }
  let match = pathname.match(/^\/api\/admin\/categories\/([^/]+)$/);
  if (request.method === 'PATCH' && match) {
    return json({ slug: await saveCategory(env, request, admin, decodeURIComponent(match[1]), body) });
  }
  if (request.method === 'GET' && pathname === '/api/admin/products') {
    return json(await listProducts(env, false));
  }
  if (request.method === 'POST' && pathname === '/api/admin/products') {
    return json({ id: await saveProduct(env, request, admin, null, body) }, 201);
  }
  match = pathname.match(/^\/api\/admin\/products\/(\d+)$/);
  if (request.method === 'PATCH' && match) {
    return json({ id: await saveProduct(env, request, admin,
      integer(match[1], 'Product ID', 1, Number.MAX_SAFE_INTEGER), body) });
  }
  match = pathname.match(/^\/api\/admin\/variants\/(\d+)$/);
  if (request.method === 'PATCH' && match) {
    await saveVariant(env, request, admin, integer(match[1], 'Variant ID', 1, Number.MAX_SAFE_INTEGER), body);
    return json({ success: true });
  }
  match = pathname.match(/^\/api\/admin\/sets\/([^/]+)$/);
  if (request.method === 'PATCH' && match) {
    await saveSet(env, request, admin, decodeURIComponent(match[1]), body);
    return json({ success: true });
  }
  return null;
}

const FONT_OPTIONS = ['original', 'system', 'serif', 'outfit'];

function color(value, label, emptyAllowed = false) {
  const input = string(value, label, 7, !emptyAllowed);
  if (input === '' || /^#[a-f0-9]{6}$/i.test(input)) return input;
  throw new InputError(`Choose a valid color for ${label}.`);
}

function choice(value, options, label) {
  if (!options.includes(value)) throw new InputError(`Choose a valid ${label}.`);
  return value;
}

function validateTheme(value) {
  const input = record(value, 'Theme');
  const theme = { ...themeDefaults };
  for (const key of Object.keys(theme).filter((key) => String(theme[key]).startsWith('#'))) {
    if (Object.hasOwn(input, key)) theme[key] = color(input[key], key);
  }
  theme.font = choice(input.font ?? theme.font, FONT_OPTIONS, 'body font');
  theme.headingFont = choice(input.headingFont ?? theme.headingFont, FONT_OPTIONS, 'heading font');
  theme.columns = choice(input.columns ?? theme.columns, ['auto', '2', '3', '4', '5'], 'catalogue columns');
  theme.spacing = choice(input.spacing ?? theme.spacing, ['original', 'compact', 'wide'], 'section spacing');
  theme.heroImage = choice(input.heroImage ?? theme.heroImage, ['left', 'right'], 'hero image position');
  theme.textSize = integer(input.textSize ?? theme.textSize, 'Text size', 12, 22);
  theme.width = integer(input.width ?? theme.width, 'Page width', 900, 1650);
  theme.radius = integer(input.radius ?? theme.radius, 'Card radius', 0, 32);
  theme.showFooter = flag(input.showFooter ?? true, 'Footer visibility');
  return theme;
}

function validateSections(value) {
  if (!Array.isArray(value) || value.length !== sectionDefaults.length) {
    throw new InputError('Supply the complete section layout.');
  }
  const known = new Set(sectionDefaults.map(({ id }) => id));
  return value.map((item) => {
    const { id, enabled, background, alignment } = record(item, 'Section');
    if (!known.delete(id)) throw new InputError('Use each storefront section once.');
    return {
      id,
      enabled: flag(enabled, 'Section visibility'),
      background: color(background || '', id, true),
      alignment: choice(alignment ?? 'original', ['original', 'left', 'center', 'right'], 'heading alignment'),
    };
  });
}

function validateCopy(value) {
  const input = record(value, 'Website copy');
  return Object.fromEntries(['bn', 'en'].map((lang) => {
    const pairs = Object.entries(record(input[lang] ?? {}, 'Translations')).map(([key, text]) => {
      if (!Object.hasOwn(copyDefaults[lang], key)) throw new InputError(`Unknown text field ${key}.`);
      return [key, string(text, key, 4000, false)];
    });
    return [lang, Object.fromEntries(pairs)];
  }));
}

function validateDelivery(value) {
  const input = record(value, 'Delivery');
  if (!Array.isArray(input.zones) || input.zones.length < 1 || input.zones.length > 20) {
    throw new InputError('Add one to twenty delivery areas.');
  }
  const zones = input.zones.map((item) => {
    const zone = record(item, 'Delivery area');
    return {
      id: slug(zone.id || crypto.randomUUID(), 'area code', /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/),
      name_bn: string(zone.name_bn, 'Bengali area name', 100),
      name_en: string(zone.name_en || zone.name_bn, 'English area name', 100),
      detail_bn: string(zone.detail_bn ?? '', 'Bengali delivery detail', 300, false),
      detail_en: string(zone.detail_en ?? '', 'English delivery detail', 300, false),
      fee: integer(zone.fee, 'Delivery fee'),
      enabled: flag(zone.enabled, 'Area visibility'),
    };
  });
  if (new Set(zones.map(({ id }) => id)).size !== zones.length || !zones.some(({ enabled }) => enabled)) {
    throw new InputError('Use unique area codes and keep at least one delivery area visible.');
  }
  return { free: flag(input.free, 'Free delivery'), zones };
}

function validateAnnouncement(value) {
  const input = record(value, 'Announcement carousel');
  if (!Array.isArray(input.slides) || input.slides.length > 12) throw new InputError('Add up to 12 announcements.');
  return {
    enabled: flag(input.enabled, 'Top bar'),
    interval: integer(input.interval, 'Seconds per slide', 3, 30),
    slides: input.slides.map((value) => {
      const slide = record(value, 'Slide');
      return {
        title_bn: string(slide.title_bn ?? '', 'Bengali slide heading', 50, false),
        title_en: string(slide.title_en ?? '', 'English slide heading', 50, false),
        text_bn: string(slide.text_bn, 'Bengali announcement', 130),
        text_en: string(slide.text_en || slide.text_bn, 'English announcement', 130),
        link: webLink(slide.link ?? '', 'Announcement link', true),
      };
    }),
  };
}

const websiteFields = {
  ...Object.fromEntries(Object.keys(brandSettings).map((key) => [key, (value) =>
    string(value, key, key.startsWith('business_address') ? 500 : 100)])),
  contact_phone: (value) => phone(value, 'hotline number'),
  contact_whatsapp: (value) => phone(value, 'WhatsApp number', true),
  contact_email: (value) => {
    const email = string(value, 'store email', 250);
    if (!/^[^\s@:]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)) throw new InputError('Enter a valid store email.');
    return email;
  },
  logo: (value) => imageUrl(value, 'Store logo', true),
  facebook_url: (value) => webLink(value, 'Facebook link'),
  instagram_url: (value) => webLink(value, 'Instagram link'),
  announcement: validateAnnouncement,
  delivery: validateDelivery,
  theme: validateTheme,
  sections: validateSections,
  media: (value) => {
    const input = record(value, 'Store images');
    return Object.fromEntries(Object.keys(mediaDefaults).map((key) =>
      [key, imageUrl(input[key] ?? mediaDefaults[key], key)]));
  },
  copy: validateCopy,
};

function validatePayments(value) {
  const input = record(value, 'Payment methods');
  const methods = Object.fromEntries(Object.keys(paymentDefaults).map((key) => {
    const method = record(input[key], key);
    const enabled = flag(method.enabled, key);
    return [key, {
      enabled,
      name_bn: string(method.name_bn, key + ' Bengali label', 75),
      name_en: string(method.name_en || method.name_bn, key + ' English label', 75),
      number: key === 'cod' || (!enabled && !method.number) ? '' : phone(method.number, key + ' account number'),
    }];
  }));
  if (!Object.values(methods).some(({ enabled }) => enabled)) {
    throw new InputError('Keep at least one payment method enabled.');
  }
  return methods;
}

async function updateRevision(env, key, expected, writes, admin, request, action, details) {
  const revisionKey = key + '_revision';
  const current = Number((await queryGet(env, 'SELECT value FROM store_settings WHERE key = ?;', [revisionKey]))?.value ?? 0);
  if (expected !== current) {
    throw new InputError('These settings changed in another session. Reload the page and apply your changes again.', 409);
  }
  const next = current + 1;
  const statements = [[`
    INSERT INTO store_settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
    WHERE CAST(store_settings.value AS INTEGER) = ?;
  `, [revisionKey, String(next), current]]];
  for (const [field, value] of writes) {
    statements.push([`
      INSERT INTO store_settings (key, value)
      SELECT ?, ? WHERE (SELECT value FROM store_settings WHERE key = ?) = ?
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP;
    `, [field, typeof value === 'string' ? value : JSON.stringify(value), revisionKey, String(next)]]);
  }
  statements.push([`
    INSERT INTO audit_logs (admin_username, action, details, ip_address)
    SELECT ?, ?, ?, ? WHERE (SELECT value FROM store_settings WHERE key = ?) = ?;
  `, [admin.username, action, details, request.headers.get('CF-Connecting-IP') || '', revisionKey, String(next)]]);
  const results = await queryBatch(env, statements);
  if (results[0].meta.changes !== 1) {
    throw new InputError('These settings changed in another session. Reload the page and apply your changes again.', 409);
  }
  return next;
}

async function websiteApi(request, env, pathname, admin, body) {
  if (request.method === 'GET' && pathname === '/api/admin/website') {
    const { revisions, ...settings } = await readStoreFor(env, true);
    return json({ settings, copyDefaults, themeDefaults, revisions });
  }
  if (request.method === 'PATCH' && pathname === '/api/admin/website') {
    const { changes, revision: expected } = record(body, 'Settings');
    const fields = Object.entries(record(changes, 'Website changes')).map(([key, value]) => {
      if (!Object.hasOwn(websiteFields, key)) throw new InputError('This website field is unavailable.');
      return [key, websiteFields[key](value)];
    });
    if (fields.length === 0) throw new InputError('Choose a setting to update.');
    const revision = await updateRevision(env, 'website', expected, fields, admin, request, 'save_website',
      fields.map(([key]) => key).join(', '));
    return json({ success: true, revision, settings: await readStoreFor(env) });
  }
  if (request.method === 'PATCH' && pathname === '/api/admin/payments') {
    if (admin.role !== 'superadmin') throw new InputError('A store owner account is required.', 403);
    const { payments, revision: expected, password } = record(body, 'Payment settings');
    await verifyCurrentPassword(env, admin, password);
    const methods = validatePayments(payments);
    const revision = await updateRevision(env, 'payment', expected, [['payments', methods]], admin, request,
      'save_payment_settings', 'Mobile payment and COD settings updated');
    return json({ success: true, revision, payments: methods });
  }
  if (request.method === 'POST' && pathname === '/api/admin/password') {
    const { password, new_password: newPassword } = record(body, 'Password change');
    if (typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 128) {
      throw new InputError('Use 12 to 128 characters for the new password.');
    }
    const user = await verifyCurrentPassword(env, admin, password);
    if (await verifyPassword(newPassword, user.password_hash, user.salt)) {
      throw new InputError('Choose a different password.');
    }
    const salt = randomBytes(16).toString('hex');
    const passwordHash = await hashPassword(newPassword, salt);
    const token = randomToken();
    await queryBatch(env, [
      ['UPDATE admin_users SET password_hash = ?, salt = ? WHERE id = ?;', [passwordHash, salt, user.id]],
      ['DELETE FROM admin_sessions;', []],
      ['INSERT INTO admin_sessions (token, user_id, username, role, expires_at) VALUES (?, ?, ?, ?, ?);',
        [token, user.id, user.username, user.role, Date.now() + SESSION_SECONDS * 1000]],
    ]);
    await audit(env, admin, request, 'change_admin_password', 'Other sessions signed out');
    return json({ success: true }, 200, { 'Set-Cookie': sessionCookie(token) });
  }
  if (request.method === 'POST' && pathname === '/api/admin/images') {
    const type = (request.headers.get('content-type') || '').split(';')[0].trim();
    const format = Object.hasOwn(IMAGE_TYPES, type) ? IMAGE_TYPES[type] : null;
    const data = await requestBytes(request, MAX_UPLOAD_BYTES);
    if (!format || !format.valid(data)) {
      throw new InputError('Upload a JPG, PNG or WebP image up to 1.5 MB.');
    }
    const name = `${crypto.randomUUID()}.${format.extension}`;
    await queryRun(env, `
      INSERT INTO uploads (filename, content_type, data) VALUES (?, ?, ?)
    `, [name, type, data.buffer]);
    return json({ url: '/uploads/' + name }, 201);
  }
  return null;
}

async function loadAdminOrders(env, searchParams, limit = null) {
  let sql = 'SELECT * FROM orders WHERE 1=1';
  const params = [];
  const status = searchParams.get('status');
  const search = searchParams.get('search');
  if (status && status !== 'all') {
    sql += ' AND order_status = ?';
    params.push(status);
  }
  if (search?.trim()) {
    sql += ' AND (order_code LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)';
    const term = `%${search.trim()}%`;
    params.push(term, term, term);
  }
  sql += ' ORDER BY created_at DESC';
  if (limit !== null) {
    sql += ' LIMIT ?';
    params.push(limit);
  }
  const orders = await queryAll(env, sql, params);
  if (!orders.length) return orders;
  const byOrder = new Map(orders.map((order) => [order.id, []]));
  const ids = orders.map((order) => order.id);
  for (let index = 0; index < ids.length; index += 400) {
    const chunk = ids.slice(index, index + 400);
    const items = await queryAll(env, `
      SELECT * FROM order_items WHERE order_id IN (${chunk.map(() => '?').join(',')}) ORDER BY id;
    `, chunk);
    for (const item of items) byOrder.get(item.order_id)?.push(item);
  }
  for (const order of orders) order.items = byOrder.get(order.id) || [];
  return orders;
}

async function adminOrdersApi(request, env, pathname, admin) {
  const url = new URL(request.url);
  if (request.method === 'GET' && pathname === '/api/admin/orders') {
    return json(await loadAdminOrders(env, url.searchParams, 100));
  }
  if (request.method === 'GET' && pathname === '/api/admin/orders/export.xlsx') {
    const [orders, store] = await Promise.all([
      loadAdminOrders(env, url.searchParams),
      readStoreFor(env),
    ]);
    const orderRows = [
      ['Order Code', 'Date & Time', 'Customer Name', 'Mobile Number', 'Delivery Area', 'Delivery Address',
        'Items', 'Total Qty', 'Subtotal (BDT)', 'Delivery Fee (BDT)', 'Total Amount (BDT)',
        'Payment Method', 'Payment Number', 'Payment Status', 'Order Status', 'Order Notes'],
      ...orders.map((order) => {
        const items = order.items || [];
        const totalQty = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
        const itemSummary = items.map((item) =>
          `${item.product_name_bn} (${item.size_label}) × ${item.quantity}`).join('\n');
        const zoneName = order.zone_name_bn ||
          store.delivery?.zones?.find((zone) => zone.id === order.delivery_zone)?.name_bn || order.delivery_zone;
        const paymentName = order.payment_name_bn ||
          store.payments?.[order.payment_method]?.name_bn || order.payment_method;
        return [
          order.order_code, order.created_at, order.customer_name,
          { v: String(order.customer_phone ?? ''), s: 0 }, zoneName,
          { v: order.delivery_address, s: 3 }, { v: itemSummary, s: 3 }, totalQty,
          Number(order.subtotal || 0), Number(order.delivery_fee || 0), Number(order.total_amount || 0),
          paymentName, { v: String(order.payment_number || ''), s: 0 },
          order.payment_status, order.order_status, { v: order.order_notes || '', s: 3 },
        ];
      }),
    ];
    const itemRows = [
      ['Order Code', 'Date & Time', 'Customer Name', 'Mobile Number', 'Product (BN)', 'Product (EN)',
        'Size', 'Unit Price (BDT)', 'Quantity', 'Line Total (BDT)', 'Order Status'],
      ...orders.flatMap((order) => (order.items || []).map((item) => [
        order.order_code, order.created_at, order.customer_name,
        { v: String(order.customer_phone ?? ''), s: 0 }, item.product_name_bn, item.product_name_en,
        item.size_label, Number(item.unit_price || 0), Number(item.quantity || 0),
        Number(item.total_price || 0), order.order_status,
      ])),
    ];
    const workbook = buildWorkbook([
      { name: 'Orders', rows: orderRows },
      { name: 'Order Items', rows: itemRows },
    ]);
    const dateStamp = new Date().toISOString().slice(0, 10);
    return new Response(workbook, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="polo-mart-orders-${dateStamp}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  }
  const match = pathname.match(/^\/api\/admin\/orders\/(\d+)\/status$/);
  if (request.method === 'PATCH' && match) {
    const body = await requestJson(request);
    const { status, comment, payment_status } = body;
    if ((status && !['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'].includes(status)) ||
        (payment_status && !['unpaid', 'pending_verification', 'paid'].includes(payment_status))) {
      return json({ error: 'Select a valid order and payment status.' }, 400);
    }
    const orderId = integer(match[1], 'Order ID', 1, Number.MAX_SAFE_INTEGER);
    const currentOrder = await queryGet(env, 'SELECT * FROM orders WHERE id = ?;', [orderId]);
    if (!currentOrder) return json({ error: 'Order not found' }, 404);
    const updates = [];
    const params = [];
    if (status) { updates.push('order_status = ?'); params.push(status); }
    if (payment_status) { updates.push('payment_status = ?'); params.push(payment_status); }
    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(orderId);
    const statements = [[`UPDATE orders SET ${updates.join(', ')} WHERE id = ?;`, params]];
    if (status && status !== currentOrder.order_status) {
      statements.push([`
        INSERT INTO order_status_history (order_id, previous_status, new_status, comment, created_by)
        VALUES (?, ?, ?, ?, ?);
      `, [orderId, currentOrder.order_status, status, comment || `Status updated to ${status} by admin`, admin.username]]);
    }
    statements.push([`
      INSERT INTO audit_logs (admin_username, action, details, ip_address)
      VALUES (?, 'update_order_status', ?, ?);
    `, [admin.username,
      `Order ${currentOrder.order_code} updated to status: ${status || 'unchanged'}, payment: ${payment_status || 'unchanged'}`,
      request.headers.get('CF-Connecting-IP') || '']]);
    await queryBatch(env, statements);
    return json({ success: true });
  }
  return null;
}

async function adminStats(env) {
  const [totalOrders, pendingOrders, totalRevenue, lowStockItems, statusCounts] = await Promise.all([
    queryGet(env, 'SELECT COUNT(*) AS cnt FROM orders;'),
    queryGet(env, "SELECT COUNT(*) AS cnt FROM orders WHERE order_status = 'pending';"),
    queryGet(env, "SELECT COALESCE(SUM(total_amount), 0) AS rev FROM orders WHERE order_status NOT IN ('cancelled');"),
    queryAll(env, `
      SELECT v.*, p.name_bn, p.name_en FROM product_variants v
      JOIN products p ON v.product_id = p.id
      JOIN categories c ON c.slug = p.category
      WHERE v.stock < 15 AND v.is_active = 1 AND p.is_active = 1 AND c.is_active = 1;
    `),
    queryAll(env, 'SELECT order_status, COUNT(*) AS count FROM orders GROUP BY order_status;'),
  ]);
  return {
    total_orders: totalOrders.cnt,
    pending_orders: pendingOrders.cnt,
    total_revenue: totalRevenue.rev,
    low_stock_count: lowStockItems.length,
    low_stock_items: lowStockItems,
    status_counts: statusCounts,
  };
}

async function login(request, env) {
  const { username, password } = record(await requestJson(request), 'Login');
  if (typeof username !== 'string' || !username.trim() || username.length > 80 || !validCredential(password)) {
    throw new InputError('Username and password required');
  }
  const ipAddress = request.headers.get('CF-Connecting-IP') || 'unknown';
  await enforceLoginLimit(env, ipAddress);
  const user = username.trim() === 'admin' ? await getAdminUser(env) : null;
  if (!user || !await verifyPassword(password, user.password_hash, user.salt)) {
    await recordFailedLogin(env, ipAddress);
    throw new InputError('Invalid admin username or password.', 401);
  }
  await queryRun(env, 'DELETE FROM login_attempts WHERE ip_address = ?;', [ipAddress]);
  const token = randomToken();
  await queryRun(env, `
    INSERT INTO admin_sessions (token, user_id, username, role, expires_at) VALUES (?, ?, ?, ?, ?);
  `, [token, user.id, user.username, user.role, Date.now() + SESSION_SECONDS * 1000]);
  await queryRun(env, `
    INSERT INTO audit_logs (admin_username, action, details, ip_address)
    VALUES (?, 'login_success', 'Password session created', ?);
  `, [user.username, request.headers.get('CF-Connecting-IP') || '']);
  return json({
    success: true,
    token,
    user: { id: user.id, username: user.username, full_name: user.full_name, role: user.role },
  }, 200, { 'Set-Cookie': sessionCookie(token), 'Cache-Control': 'no-store' });
}

async function removeSession(request, env) {
  const token = cookieValue(request, COOKIE_NAME) || request.headers.get('x-admin-token');
  if (token) await queryRun(env, 'DELETE FROM admin_sessions WHERE token = ?;', [token]);
  return json({ success: true }, 200, {
    'Set-Cookie': sessionCookie('', 0),
    'Cache-Control': 'no-store',
  });
}

async function adminApi(request, env, pathname) {
  if (!pathname.startsWith('/api/admin/')) return null;
  const origin = request.headers.get('Origin');
  if (origin) {
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch {
      return json({ error: 'Invalid request origin' }, 403, { 'Cache-Control': 'no-store' });
    }
    if (originHost !== new URL(request.url).host) {
      return json({ error: 'Invalid request origin' }, 403, { 'Cache-Control': 'no-store' });
    }
  }
  if (request.method === 'POST' && pathname === '/api/admin/login') return login(request, env);
  if (request.method === 'POST' && pathname === '/api/admin/logout') {
    return removeSession(request, env);
  }

  const admin = await requireAdmin(request, env);
  if (request.method === 'GET' && pathname === '/api/admin/me') {
    return json({ user: { userId: admin.user_id, username: admin.username, role: admin.role } },
      200, { 'Cache-Control': 'no-store' });
  }
  if (request.method === 'GET' && pathname === '/api/admin/stats') {
    return json(await adminStats(env), 200, { 'Cache-Control': 'no-store' });
  }
  if (request.method === 'GET' && pathname === '/api/admin/export') {
    const [products, variants, categories, settings, orders, orderItems, customers, movements, history] =
      await Promise.all([
        queryAll(env, 'SELECT * FROM products;'),
        queryAll(env, 'SELECT * FROM product_variants;'),
        listCategories(env),
        readStoreFor(env),
        queryAll(env, 'SELECT * FROM orders;'),
        queryAll(env, 'SELECT * FROM order_items;'),
        queryAll(env, 'SELECT * FROM customers;'),
        queryAll(env, 'SELECT * FROM inventory_movements;'),
        queryAll(env, 'SELECT * FROM order_status_history;'),
      ]);
    return json({
      exported_at: new Date().toISOString(),
      brand: settings.brand_name_en,
      settings,
      categories,
      products,
      variants,
      orders,
      order_items: orderItems,
      customers,
      inventory_movements: movements,
      order_status_history: history,
    }, 200, {
      'Content-Disposition': `attachment; filename=polo-mart-backup-${Date.now()}.json`,
      'Cache-Control': 'no-store',
    });
  }

  const body = ['POST', 'PATCH', 'PUT'].includes(request.method) &&
    pathname !== '/api/admin/images' ? await requestJson(request) : {};
  const catalogueResponse = await catalogueApi(request, env, pathname, admin, body);
  if (catalogueResponse) return catalogueResponse;
  const websiteResponse = await websiteApi(request, env, pathname, admin, body);
  if (websiteResponse) return websiteResponse;
  const ordersResponse = await adminOrdersApi(request, env, pathname, admin);
  if (ordersResponse) return ordersResponse;
  return json({ error: 'Endpoint not found' }, 404, { 'Cache-Control': 'no-store' });
}

async function serveUpload(request, env, pathname) {
  const name = pathname.slice('/uploads/'.length);
  if (!/^[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp)$/i.test(name)) return new Response('Not found', { status: 404 });
  const image = await queryGet(env, `
    SELECT content_type, data FROM uploads WHERE filename = ?
  `, [name]);
  if (!image) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  headers.set('Content-Type', image.content_type);
  headers.set('Cache-Control', 'public, max-age=2592000, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(image.data, { headers });
}

async function handle(request, env) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  try {
    if (pathname.startsWith('/api/admin/')) {
      const response = await adminApi(request, env, pathname);
      if (!response) return json({ error: 'Endpoint not found' }, 404, { 'Cache-Control': 'no-store' });
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      return new Response(response.body, { status: response.status, headers });
    }
    if (pathname.startsWith('/api/')) {
      const response = await publicApi(request, env, pathname);
      return response || json({ error: 'Endpoint not found' }, 404);
    }
    if (pathname.startsWith('/uploads/')) return await serveUpload(request, env, pathname);
    if (pathname === '/admin' || pathname === '/admin/products' ||
        pathname === '/admin/website' || pathname === '/admin.html') {
      const page = await env.ASSETS.fetch(new Request(new URL('/admin.html', url.origin), request));
      if (!page.ok) return page;
      const html = (await page.text()).replace(
        '<meta name="admin-auth-mode" content="password">',
        '<meta name="admin-auth-mode" content="password"><meta name="admin-image-limit" content="1500000">'
      );
      return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    if (pathname === '/' || pathname === '/index.html') return await sendStorefront(request, env);

    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 404) return asset;
    return await sendStorefront(request, env);
  } catch (error) {
    if (error instanceof InputError) {
      return json({ error: error.message }, error.status,
        pathname.startsWith('/api/admin/') || pathname.startsWith('/admin')
          ? { 'Cache-Control': 'no-store' } : {});
    }
    console.error('Cloudflare Worker request failed:', error);
    const message = String(error?.message || '').toUpperCase();
    if (message.includes('UNIQUE CONSTRAINT FAILED') || message.includes('SQLITE_CONSTRAINT')) {
      return json({ error: 'A product URL, category code or SKU already exists.' }, 409,
        pathname.startsWith('/api/admin/') ? { 'Cache-Control': 'no-store' } : {});
    }
    return json({ error: 'The request could not be completed.' }, 500,
      pathname.startsWith('/api/admin/') ? { 'Cache-Control': 'no-store' } : {});
  }
}

export default { fetch: handle };

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const path = require('path');
const fs = require('node:fs');
const crypto = require('crypto');
const {
  queryGet,
  queryAll,
  queryRun,
  verifyPassword,
  initDatabase,
  withTransaction,
} = require('./db');
const { readStore, storeText } = require('./store');
const { listProducts, listCategories, groupProducts, addCatalogueRoutes } = require('./catalog-admin');
const { addWebsiteRoutes } = require('./website-admin');
const { buildWorkbook } = require('./xlsx');
const { InputError } = require('./validation');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const publicDirectory = path.join(__dirname, '..', 'public');
const databasePath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'stylife.db');
const uploadDirectory = process.env.UPLOAD_DIR || path.join(path.dirname(databasePath), 'uploads');
const cookieName = 'polo_mart_admin_session';
const sessionDuration = 24 * 60 * 60 * 1000;
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' };

// Simple in-memory session store mapped to user
const activeSessions = new Map();
const failedPasswords = new Map();

function pruneExpired(entries) {
  for (const [key, item] of entries) {
    if (item.expiresAt <= Date.now()) entries.delete(key);
  }
}

function passwordAttempt(req) {
  pruneExpired(failedPasswords);
  const attempts = failedPasswords.get(req.ip) || { count: 0, expiresAt: Date.now() + 60_000 };
  if (attempts.count >= 10) throw new InputError('Too many attempts. Try again in a minute.', 429);
  return attempts;
}

function passwordFailed(req, attempts) {
  attempts.count += 1;
  failedPasswords.set(req.ip, attempts);
}

function validCredential(password) {
  return typeof password === 'string' && password.length > 0 && password.length <= 128;
}

async function checkPassword(req, get, password) {
  const attempts = passwordAttempt(req);
  const admin = await get('SELECT * FROM admin_users WHERE id = ?;', [req.admin.userId]);
  if (!admin || !validCredential(password) || !verifyPassword(password, admin.password_hash, admin.salt)) {
    passwordFailed(req, attempts);
    throw new InputError('The current password is incorrect.', 403);
  }
  return admin;
}

function setAdminSession(res, admin) {
  const token = createSession(admin.id, admin.username, admin.role);
  res.cookie(cookieName, token, { ...cookieOptions, maxAge: sessionDuration });
  return token;
}

function replaceAdminSessions(res, admin) {
  for (const [token, session] of activeSessions) {
    if (session.userId === admin.id) activeSessions.delete(token);
  }
  return setAdminSession(res, admin);
}

// Create a random session token
function createSession(userId, username, role) {
  pruneExpired(activeSessions);
  const sessionId = crypto.randomBytes(32).toString('hex');
  const sessionData = {
    userId,
    username,
    role,
    expiresAt: Date.now() + sessionDuration,
  };
  activeSessions.set(sessionId, sessionData);
  return sessionId;
}

function authMiddleware(req, res, next) {
  const token = req.cookies?.[cookieName] || req.headers['x-admin-token'];
  if (!token || !activeSessions.has(token)) {
    return res.status(401).json({ error: 'Unauthorized: Admin session required' });
  }
  const session = activeSessions.get(token);
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token);
    return res.status(401).json({ error: 'Session expired' });
  }
  req.admin = session;
  next();
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use('/api/admin', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const origin = req.get('origin');
  if (origin && !['GET', 'HEAD'].includes(req.method)) {
    let host;
    try { host = new URL(origin).host; } catch { return res.status(403).json({ error: 'Invalid request origin' }); }
    if (host !== req.get('host')) return res.status(403).json({ error: 'Invalid request origin' });
  }
  next();
});
const publicCors = cors();
app.use((req, res, next) => req.path.startsWith('/api/admin') ? next() : publicCors(req, res, next));
app.use(express.json({ limit: '256kb' }));
app.use(cookieParser());

app.use('/uploads', express.static(uploadDirectory, { index: false, immutable: true, maxAge: '30d' }));
app.use(express.static(publicDirectory, { index: false }));

app.get(['/admin', '/admin/products', '/admin/website'], (req, res) => {
  res.sendFile(path.join(publicDirectory, 'admin.html'));
});

const storefront = fs.readFileSync(path.join(publicDirectory, 'index.html'), 'utf8');
function escaped(value) {
  const html = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, (character) => html[character]);
}

async function sendStorefront(req, res) {
  const settings = await readStore(queryAll);
  const metadata = {
    meta_description: storeText(settings, 'bn', 'meta_description'),
    meta_keywords: storeText(settings, 'bn', 'meta_keywords'),
    meta_social_title: storeText(settings, 'bn', 'meta_social_title'),
    logo: settings.logo,
  };
  const html = storefront
    .replace(/<title>[^<]*<\/title>/, () => '<title>' + escaped(storeText(settings, 'bn', 'meta_title')) + '</title>')
    .replace(/data-meta="(\w+)" (content|href)="[^"]*"/g, (tag, key, attr) =>
      Object.hasOwn(metadata, key) ? `data-meta="${key}" ${attr}="${escaped(metadata[key])}"` : tag);
  res.type('html').send(html);
}

app.get(['/', '/index.html'], sendStorefront);

function publicProduct(product) {
  return {
    ...product,
    variants: product.variants.map(({ stock, ...variant }) => ({ ...variant, in_stock: stock > 0 })),
  };
}

app.get('/api/products', async (req, res) => res.json((await listProducts(true)).map(publicProduct)));

app.get('/api/products/:slug', async (req, res) => {
  const product = await queryGet(`
    SELECT p.* FROM products p JOIN categories c ON c.slug = p.category
    WHERE p.slug = ? AND p.is_active = 1 AND c.is_active = 1;
  `, [req.params.slug]);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  const variants = await queryAll('SELECT * FROM product_variants WHERE product_id = ? AND is_active = 1 ORDER BY sort_order, id;', [product.id]);
  res.json(publicProduct(groupProducts([product], variants)[0]));
});

app.get('/api/settings', async (req, res) => {
  const settings = await readStore(queryAll);
  settings.categories = await listCategories(true);
  res.json(settings);
});

// Checkout uses the current sale price and commits each size's stock with the order.
app.post('/api/checkout', async (req, res) => {
  const {
    customer_name,
    customer_phone,
    customer_email,
    delivery_address,
    delivery_zone,
    payment_method,
    order_notes,
    items,
    expected_total,
    lang,
  } = req.body || {};
  const language = lang === 'en' ? 'en' : 'bn';
  const invalid = (key) => res.status(400).json({ error_key: key, error: storeText({ copy: {} }, language, key) });

  if (typeof customer_name !== 'string' || customer_name.trim().length < 2) {
    return invalid('error_name');
  }

  const cleanPhone = typeof customer_phone === 'string' ? customer_phone.replace(/[\s\-\+]/g, '') : '';
  if (!/^(?:8801|01)[3-9]\d{8}$/.test(cleanPhone)) {
    return invalid('error_phone');
  }
  const normalizedPhone = cleanPhone.startsWith('8801') ? cleanPhone.slice(2) : cleanPhone;

  if (typeof delivery_address !== 'string' || delivery_address.trim().length < 5) {
    return invalid('error_address');
  }

  if (!Array.isArray(items) || items.length === 0) {
    return invalid('cart_empty');
  }

  const quantities = new Map();
  for (const item of items) {
    const variantId = Number(item?.variant_id);
    const quantity = Number(item?.quantity) + (quantities.get(variantId) || 0);
    if (!Number.isSafeInteger(variantId) || variantId <= 0 ||
        !Number.isSafeInteger(Number(item?.quantity)) || Number(item.quantity) <= 0 ||
        !Number.isSafeInteger(quantity)) {
      return invalid('error_size');
    }
    quantities.set(variantId, quantity);
  }

  const name = customer_name.trim();
  const address = delivery_address.trim();
  const email = typeof customer_email === 'string' ? customer_email.trim() : null;
  const notes = typeof order_notes === 'string' ? order_notes.trim() : null;
  const payment = payment_method ?? 'cod';

  try {
    const result = await withTransaction(async ({ queryGet, queryAll, queryRun }) => {
      const store = await readStore(queryAll);
      const fail = (key, params = {}) => ({ error: storeText(store, language, key, params), error_key: key, params });
      const zone = store.delivery.zones.find(({ id, enabled }) => enabled && id === delivery_zone);
      if (!zone) return fail('error_zone');
      const method = Object.hasOwn(store.payments, payment) ? store.payments[payment] : null;
      if (!method?.enabled) return fail('error_payment');
      const delivery_fee = store.delivery.free ? 0 : zone.fee;
      const paymentStatus = payment === 'cod' ? 'unpaid' : 'pending_verification';
      const orderItems = [];
      for (const [variantId, quantity] of quantities) {
        const variant = await queryGet(`
          SELECT v.*, p.name_bn, p.name_en
          FROM product_variants v
          JOIN products p ON v.product_id = p.id
          JOIN categories c ON p.category = c.slug
          WHERE v.id = ? AND v.is_active = 1 AND p.is_active = 1 AND c.is_active = 1;
        `, [variantId]);

        if (!variant) return fail('error_unavailable');
        if (variant.stock < quantity) {
          return fail('error_stock', { item: `${variant['name_' + language]} (${variant.size_label})` });
        }

        orderItems.push({ ...variant, quantity, lineTotal: variant.price * quantity });
      }

      const subtotal = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);
      const total = subtotal + delivery_fee;
      if (expected_total !== undefined && expected_total !== total) {
        return { error: 'The price or delivery fee changed. Review the current total and try again.', error_key: 'checkout_total_changed', conflict: true };
      }
      const code = `PM-${new Date().getFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      const { lastID: orderId } = await queryRun(`
        INSERT INTO orders (
          order_code, customer_name, customer_phone, customer_email,
          delivery_address, delivery_zone, delivery_fee, subtotal, total_amount,
          payment_method, payment_status, order_status, order_notes,
          payment_name_bn, payment_name_en, payment_number, zone_name_bn, zone_name_en
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?);
      `, [code, name, normalizedPhone, email, address, delivery_zone, delivery_fee,
        subtotal, total, payment, paymentStatus, notes, method.name_bn, method.name_en,
        method.number || null, zone.name_bn, zone.name_en]);

      for (const item of orderItems) {
        await queryRun(`
          INSERT INTO order_items (
            order_id, product_id, variant_id, product_name_bn, product_name_en,
            size_label, unit_price, quantity, total_price
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
        `, [orderId, item.product_id, item.id, item.name_bn, item.name_en,
          item.size_label, item.price, item.quantity, item.lineTotal]);

        const newStock = item.stock - item.quantity;
        await queryRun('UPDATE product_variants SET stock = ? WHERE id = ?;', [newStock, item.id]);
        await queryRun(`
          INSERT INTO inventory_movements (variant_id, change_type, quantity, previous_stock, new_stock, reason)
          VALUES (?, 'order_placed', ?, ?, ?, ?);
        `, [item.id, -item.quantity, item.stock, newStock, `Customer order ${code}`]);
      }

      await queryRun(`
        INSERT INTO customers (name, phone, email, address, delivery_zone)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(phone) DO UPDATE SET
          name = excluded.name,
          email = coalesce(excluded.email, customers.email),
          address = excluded.address,
          delivery_zone = excluded.delivery_zone;
      `, [name, normalizedPhone, email, address, delivery_zone]);

      await queryRun(`
        INSERT INTO order_status_history (order_id, previous_status, new_status, comment, created_by)
        VALUES (?, NULL, 'pending', 'Order placed by customer via website', 'customer');
      `, [orderId]);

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
        `ডেলিভারি চার্জ: ৳${delivery_fee}`,
        `*সর্বমোট: ৳${total}*`,
        `পেমেন্ট মাধ্যম: ${method.name_bn}`,
        ...(payment === 'cod' ? [] : ['ট্রানজেকশন আইডি: ']),
      ].join('\n');

      await queryRun(`
        INSERT INTO notifications (order_id, channel, status, recipient, payload)
        VALUES (?, 'whatsapp_manual', 'prepared', ?, ?);
      `, [orderId, store.contact_whatsapp, whatsappText]);

      const encodedMessage = encodeURIComponent(whatsappText);
      return {
        success: true,
        order_code: code,
        order_id: orderId,
        customer_name: name,
        customer_phone: normalizedPhone,
        subtotal,
        delivery_fee,
        delivery_zone,
        total_amount: total,
        payment_method: payment,
        payment_status: paymentStatus,
        order_status: 'pending',
        whatsapp_text: encodedMessage,
        whatsapp_url: `https://wa.me/${store.contact_whatsapp}?text=${encodedMessage}`,
        payment_name_bn: method.name_bn,
        payment_name_en: method.name_en,
        zone_name_bn: zone.name_bn,
        zone_name_en: zone.name_en,
        ...(payment === 'cod' ? {} : { payment_number: method.number }),
      };
    });

    return res.status(result.conflict ? 409 : result.error ? 400 : 201).json(result);
  } catch (err) {
    console.error('Checkout error:', err);
    return res.status(500).json({ error_key: 'error_checkout', error: storeText({ copy: {} }, language, 'error_checkout') });
  }
});

// 5. Protected Customer Order Tracking (requires Order Code + Phone)
app.post('/api/orders/track', async (req, res) => {
  try {
    const { order_code, phone, lang } = req.body || {};
    const language = lang === 'en' ? 'en' : 'bn';
    if (typeof order_code !== 'string' || !order_code.trim() || typeof phone !== 'string' || !phone.trim()) {
      return res.status(400).json({ error_key: 'error_track_fields', error: storeText({ copy: {} }, language, 'error_track_fields') });
    }

    const cleanPhone = (phone || '').replace(/[\s\-\+]/g, '');
    const normalizedPhone = cleanPhone.startsWith('8801') ? cleanPhone.slice(2) : cleanPhone;

    const order = await queryGet(`
      SELECT * FROM orders
      WHERE UPPER(order_code) = UPPER(?) AND customer_phone = ?;
    `, [order_code.trim(), normalizedPhone]);

    if (!order) {
      return res.status(404).json({ error_key: 'error_track_missing', error: storeText({ copy: {} }, language, 'error_track_missing') });
    }

    const items = await queryAll('SELECT * FROM order_items WHERE order_id = ?;', [order.id]);
    const history = await queryAll('SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC;', [order.id]);

    res.json({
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
  } catch (err) {
    console.error('Tracking error:', err);
    res.status(500).json({ error: 'Failed to retrieve order status' });
  }
});

// ----------------------------------------------------
// Admin Authentication & Endpoints (Protected)
// ----------------------------------------------------

// Admin Login
app.post('/api/admin/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || !username.trim() || username.length > 80 || !validCredential(password)) {
    throw new InputError('Username and password required');
  }
  const attempts = passwordAttempt(req);
  const admin = await queryGet('SELECT * FROM admin_users WHERE username = ?;', [username.trim()]);
  if (!admin || !verifyPassword(password, admin.password_hash, admin.salt)) {
    passwordFailed(req, attempts);
    await queryRun(`
      INSERT INTO audit_logs (admin_username, action, details, ip_address)
      VALUES (?, 'login_failed', 'Invalid credentials attempt', ?);
    `, [username, req.ip]);
    throw new InputError('Invalid admin username or password', 401);
  }
  await queryRun(`
    INSERT INTO audit_logs (admin_username, action, details, ip_address)
    VALUES (?, 'login_success', 'Admin session created', ?);
  `, [admin.username, req.ip]);
  failedPasswords.delete(req.ip);
  res.json({
    success: true,
    token: setAdminSession(res, admin),
    user: { id: admin.id, username: admin.username, full_name: admin.full_name, role: admin.role },
  });
});

app.post('/api/admin/logout', (req, res) => {
  activeSessions.delete(req.cookies?.[cookieName] || req.headers['x-admin-token']);
  res.clearCookie(cookieName, cookieOptions);
  res.json({ success: true });
});

// Admin Session Check
app.get('/api/admin/me', authMiddleware, (req, res) => {
  res.json({
    user: {
      userId: req.admin.userId,
      username: req.admin.username,
      role: req.admin.role,
    },
  });
});

// Admin Dashboard Stats
app.get('/api/admin/stats', authMiddleware, async (req, res) => {
  try {
    const totalOrders = await queryGet('SELECT COUNT(*) as cnt FROM orders;');
    const pendingOrders = await queryGet("SELECT COUNT(*) as cnt FROM orders WHERE order_status = 'pending';");
    const totalRevenue = await queryGet("SELECT COALESCE(SUM(total_amount), 0) as rev FROM orders WHERE order_status NOT IN ('cancelled');");
    const lowStockItems = await queryAll('SELECT v.*, p.name_bn, p.name_en FROM product_variants v JOIN products p ON v.product_id = p.id JOIN categories c ON c.slug = p.category WHERE v.stock < 15 AND v.is_active = 1 AND p.is_active = 1 AND c.is_active = 1;');

    const statusCounts = await queryAll(`
      SELECT order_status, COUNT(*) as count
      FROM orders
      GROUP BY order_status;
    `);

    res.json({
      total_orders: totalOrders.cnt,
      pending_orders: pendingOrders.cnt,
      total_revenue: totalRevenue.rev,
      low_stock_count: lowStockItems.length,
      low_stock_items: lowStockItems,
      status_counts: statusCounts,
    });
  } catch (err) {
    console.error('Stats error:', err);
    res.status(500).json({ error: 'Failed to fetch admin statistics' });
  }
});

async function loadAdminOrders({ status, search } = {}, limit = null) {
  let sql = 'SELECT * FROM orders WHERE 1=1';
  const params = [];

  if (typeof status === 'string' && status && status !== 'all') {
    sql += ' AND order_status = ?';
    params.push(status);
  }
  if (typeof search === 'string' && search.trim()) {
    sql += ' AND (order_code LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)';
    const s = `%${search.trim()}%`;
    params.push(s, s, s);
  }

  sql += ' ORDER BY created_at DESC';
  if (limit !== null) {
    sql += ' LIMIT ?';
    params.push(limit);
  }
  sql += ';';

  const orders = await queryAll(sql, params);
  if (!orders.length) return orders;

  const byOrder = new Map(orders.map((ord) => [ord.id, []]));
  const ids = orders.map((ord) => ord.id);
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const placeholders = chunk.map(() => '?').join(',');
    const items = await queryAll(`SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id;`, chunk);
    for (const item of items) {
      byOrder.get(item.order_id)?.push(item);
    }
  }
  for (const ord of orders) ord.items = byOrder.get(ord.id) || [];
  return orders;
}

// Admin Orders List & Filter
app.get('/api/admin/orders', authMiddleware, async (req, res) => {
  try {
    res.json(await loadAdminOrders(req.query, 100));
  } catch (err) {
    console.error('Admin orders error:', err);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Admin Orders Excel Export (.xlsx)
app.get('/api/admin/orders/export.xlsx', authMiddleware, async (req, res) => {
  try {
    const [orders, store] = await Promise.all([
      loadAdminOrders(req.query),
      readStore(queryAll),
    ]);

    const orderRows = [
      [
        'Order Code',
        'Date & Time',
        'Customer Name',
        'Mobile Number',
        'Delivery Area',
        'Delivery Address',
        'Items',
        'Total Qty',
        'Subtotal (BDT)',
        'Delivery Fee (BDT)',
        'Total Amount (BDT)',
        'Payment Method',
        'Payment Number',
        'Payment Status',
        'Order Status',
        'Order Notes',
      ],
      ...orders.map((o) => {
        const items = o.items || [];
        const totalQty = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
        const itemSummary = items
          .map((item) => `${item.product_name_bn} (${item.size_label}) × ${item.quantity}`)
          .join('\n');
        const zoneName = o.zone_name_bn
          || store.delivery?.zones?.find((zone) => zone.id === o.delivery_zone)?.name_bn
          || o.delivery_zone;
        const payName = o.payment_name_bn
          || store.payments?.[o.payment_method]?.name_bn
          || o.payment_method;
        return [
          o.order_code,
          o.created_at,
          o.customer_name,
          { v: String(o.customer_phone ?? ''), s: 0 },
          zoneName,
          { v: o.delivery_address, s: 3 },
          { v: itemSummary, s: 3 },
          totalQty,
          Number(o.subtotal || 0),
          Number(o.delivery_fee || 0),
          Number(o.total_amount || 0),
          payName,
          { v: String(o.payment_number || ''), s: 0 },
          o.payment_status,
          o.order_status,
          { v: o.order_notes || '', s: 3 },
        ];
      }),
    ];

    const itemRows = [
      [
        'Order Code',
        'Date & Time',
        'Customer Name',
        'Mobile Number',
        'Product (BN)',
        'Product (EN)',
        'Size',
        'Unit Price (BDT)',
        'Quantity',
        'Line Total (BDT)',
        'Order Status',
      ],
      ...orders.flatMap((o) => (o.items || []).map((item) => [
        o.order_code,
        o.created_at,
        o.customer_name,
        { v: String(o.customer_phone ?? ''), s: 0 },
        item.product_name_bn,
        item.product_name_en,
        item.size_label,
        Number(item.unit_price || 0),
        Number(item.quantity || 0),
        Number(item.total_price || 0),
        o.order_status,
      ])),
    ];

    const buffer = buildWorkbook([
      { name: 'Orders', rows: orderRows },
      { name: 'Order Items', rows: itemRows },
    ]);
    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="polo-mart-orders-${dateStamp}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    console.error('Admin orders Excel export error:', err);
    res.status(500).json({ error: 'Failed to export orders to Excel' });
  }
});

// Admin Update Order Status
app.patch('/api/admin/orders/:id/status', authMiddleware, async (req, res) => {
  try {
    const { status, comment, payment_status } = req.body;
    if ((status && !['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'].includes(status)) ||
        (payment_status && !['unpaid', 'pending_verification', 'paid'].includes(payment_status))) {
      return res.status(400).json({ error: 'Select a valid order and payment status.' });
    }
    const orderId = req.params.id;

    const currentOrder = await queryGet('SELECT * FROM orders WHERE id = ?;', [orderId]);
    if (!currentOrder) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const updates = [];
    const params = [];

    if (status) {
      updates.push('order_status = ?');
      params.push(status);
    }
    if (payment_status) {
      updates.push('payment_status = ?');
      params.push(payment_status);
    }
    updates.push('updated_at = CURRENT_TIMESTAMP');

    params.push(orderId);

    await queryRun(`UPDATE orders SET ${updates.join(', ')} WHERE id = ?;`, params);

    if (status && status !== currentOrder.order_status) {
      await queryRun(`
        INSERT INTO order_status_history (order_id, previous_status, new_status, comment, created_by)
        VALUES (?, ?, ?, ?, ?);
      `, [
        orderId,
        currentOrder.order_status,
        status,
        comment || `Status updated to ${status} by admin`,
        req.admin.username,
      ]);
    }

    await queryRun(`
      INSERT INTO audit_logs (admin_username, action, details, ip_address)
      VALUES (?, 'update_order_status', ?, ?);
    `, [
      req.admin.username,
      `Order ${currentOrder.order_code} updated to status: ${status || 'unchanged'}, payment: ${payment_status || 'unchanged'}`,
      req.ip,
    ]);

    res.json({ success: true });
  } catch (err) {
    console.error('Status update error:', err);
    res.status(500).json({ error: 'Failed to update order status' });
  }
});

addCatalogueRoutes(app, authMiddleware);
addWebsiteRoutes(app, authMiddleware, { uploadDirectory, checkPassword, newSession: replaceAdminSessions });

// Admin Data Export (JSON Backup)
app.get('/api/admin/export', authMiddleware, async (req, res) => {
  try {
    const products = await queryAll('SELECT * FROM products;');
    const variants = await queryAll('SELECT * FROM product_variants;');
    const categories = await listCategories();
    const settings = await readStore(queryAll);
    const orders = await queryAll('SELECT * FROM orders;');
    const orderItems = await queryAll('SELECT * FROM order_items;');
    const customers = await queryAll('SELECT * FROM customers;');
    const movements = await queryAll('SELECT * FROM inventory_movements;');
    const history = await queryAll('SELECT * FROM order_status_history;');

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename=polo-mart-backup-${Date.now()}.json`);
    res.json({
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
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to export database' });
  }
});

// Fallback to index.html for SPA frontend routing
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/assets/') || req.path.startsWith('/uploads/')) {
    return res.status(404).json({ error: 'Endpoint not found' });
  }
  return sendStorefront(req, res);
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof InputError) return res.status(error.status).json({ error: error.message });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'This upload or request is too large.' });
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request data.' });
  if (error.code === 'SQLITE_CONSTRAINT') return res.status(409).json({ error: 'A product URL, category code or SKU already exists.' });
  console.error('Request failed:', error);
  res.status(500).json({ error: 'The request could not be completed.' });
});

// Start Server after DB Init
async function startServer() {
  await initDatabase();
  app.listen(PORT, HOST, () => {
    console.log(`POLO mart running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { app, startServer };

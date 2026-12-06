const crypto = require('node:crypto');
const { queryAll, withTransaction } = require('./db');
const { readStore, saveSetting, setDefaults } = require('./store');
const { InputError, record, string, integer, flag, slug, imageUrl } = require('./validation');

const categoryCode = (value) => slug(value, 'category code', /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/);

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

async function listProducts(activeOnly) {
  const filter = activeOnly ? 'WHERE p.is_active = 1 AND c.is_active = 1' : '';
  const products = await queryAll(`
    SELECT p.* FROM products p
    JOIN categories c ON c.slug = p.category
    ${filter}
    ORDER BY p.is_featured DESC, p.sort_order, p.id;
  `);
  const variants = await queryAll(`
    SELECT * FROM product_variants ${activeOnly ? 'WHERE is_active = 1' : ''} ORDER BY sort_order, id;
  `);
  return groupProducts(products, variants);
}

async function listCategories(activeOnly = false) {
  return queryAll(`
    SELECT * FROM categories ${activeOnly ? 'WHERE is_active = 1' : ''} ORDER BY sort_order, slug;
  `);
}

async function audit(req, queryRun, action, details) {
  await queryRun(`
    INSERT INTO audit_logs (admin_username, action, details, ip_address) VALUES (?, ?, ?, ?);
  `, [req.admin.username, action, details, req.ip]);
}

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
      `product-${crypto.randomBytes(3).toString('hex')}`, 'product URL slug'),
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
    size.regular_price = variant.regular_price == null || variant.regular_price === '' ? null
      : integer(variant.regular_price, 'Regular price', 1);
  }
  if (variant.stock !== undefined || !current) size.stock = integer(variant.stock ?? 0, 'Stock');
  if (variant.sort_order !== undefined || !current) size.sort_order = integer(variant.sort_order ?? 0, 'Size position', 0, 9999);
  if (variant.sku !== undefined || !current) {
    size.sku = string(variant.sku ?? '', 'SKU', 65, false) || current?.sku || `PM-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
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

async function saveSize(queries, productId, size, before, username) {
  const { queryRun } = queries;
  const values = [size.size_label, size.sort_order, size.price, size.regular_price, size.stock, size.sku, size.is_default, size.is_active];
  let id = before?.id;
  if (id) {
    await queryRun(`
      UPDATE product_variants
      SET size_label = ?, sort_order = ?, price = ?, regular_price = ?, stock = ?, sku = ?, is_default = ?, is_active = ?
      WHERE id = ?;
    `, [...values, id]);
  } else {
    const result = await queryRun(`
      INSERT INTO product_variants (size_label, sort_order, price, regular_price, stock, sku, is_default, is_active, product_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
    `, [...values, productId]);
    id = result.lastID;
  }

  const previousStock = before?.stock ?? 0;
  if (previousStock !== size.stock) {
    await queryRun(`
      INSERT INTO inventory_movements (variant_id, change_type, quantity, previous_stock, new_stock, reason)
      VALUES (?, 'admin_adjustment', ?, ?, ?, ?);
    `, [id, size.stock - previousStock, previousStock, size.stock, `Stock adjustment by admin ${username}`]);
  }
}

function validateSizes(sizes) {
  const active = sizes.filter((size) => size.is_active);
  if (new Set(active.map((size) => size.size_label.toLowerCase())).size !== active.length) {
    throw new InputError('Size names must be unique among the visible sizes of a product.');
  }
  if (active.filter((size) => size.is_default).length > 1) throw new InputError('Select one default size.');
}

async function saveProduct(req, id) {
  const product = productInput(req.body);
  const variants = req.body.variants;
  if (!Array.isArray(variants) || variants.length > 100) throw new InputError('Supply up to 100 sizes.');

  return withTransaction(async (queries) => {
    const { queryGet, queryAll, queryRun } = queries;
    const category = await queryGet('SELECT slug FROM categories WHERE slug = ?;', [product.category]);
    if (!category) throw new InputError('Choose an existing category.');
    if (id && !await queryGet('SELECT id FROM products WHERE id = ?;', [id])) throw new InputError('Product not found.', 404);

    const current = id ? await queryAll('SELECT * FROM product_variants WHERE product_id = ?;', [id]) : [];
    const byId = new Map(current.map((variant) => [variant.id, variant]));
    const edited = new Set();
    const updates = variants.map((input, index) => {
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

    const fields = Object.keys(product);
    const values = Object.values(product);
    if (id) {
      await queryRun(`UPDATE products SET ${fields.map((field) => `${field} = ?`).join(', ')} WHERE id = ?;`, [...values, id]);
    } else {
      const result = await queryRun(`INSERT INTO products (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')});`, values);
      id = result.lastID;
    }
    for (const { before, size } of updates) {
      await saveSize(queries, id, size, before, req.admin.username);
    }
    await audit(req, queryRun, 'save_product', `Product ${id} (${product.slug})`);
    return id;
  });
}

async function saveCategory(req, code) {
  const input = record(req.body, 'Category');
  const name_en = string(input.name_en, 'English category name', 90);
  const name_bn = string(input.name_bn || name_en, 'Bengali category name', 90);
  const order = integer(input.sort_order ?? 0, 'Category position', 0, 9999);
  const active = Number(flag(input.is_active ?? true, 'Category visibility'));
  const key = categoryCode(code || input.slug || name_en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
    `category-${crypto.randomBytes(3).toString('hex')}`);

  return withTransaction(async ({ queryRun }) => {
    const result = code
      ? await queryRun('UPDATE categories SET name_bn = ?, name_en = ?, sort_order = ?, is_active = ? WHERE slug = ?;', [name_bn, name_en, order, active, key])
      : await queryRun('INSERT INTO categories (name_bn, name_en, sort_order, is_active, slug) VALUES (?, ?, ?, ?, ?);', [name_bn, name_en, order, active, key]);
    if (!result.changes) throw new InputError('Category not found.', 404);
    await audit(req, queryRun, 'save_category', key);
    return key;
  });
}

function addCatalogueRoutes(app, auth) {
  app.get('/api/admin/categories', auth, async (req, res) => res.json(await listCategories()));
  app.post('/api/admin/categories', auth, async (req, res) => res.status(201).json({ slug: await saveCategory(req) }));
  app.patch('/api/admin/categories/:slug', auth, async (req, res) => res.json({ slug: await saveCategory(req, req.params.slug) }));
  app.get('/api/admin/products', auth, async (req, res) => res.json(await listProducts(false)));
  app.post('/api/admin/products', auth, async (req, res) => res.status(201).json({ id: await saveProduct(req) }));
  app.patch('/api/admin/products/:id', auth, async (req, res) => {
    res.json({ id: await saveProduct(req, integer(req.params.id, 'Product ID', 1, Number.MAX_SAFE_INTEGER)) });
  });

  app.patch('/api/admin/variants/:id', auth, async (req, res) => {
    await withTransaction(async (queries) => {
      const { queryGet, queryAll, queryRun } = queries;
      const before = await queryGet('SELECT * FROM product_variants WHERE id = ?;', [req.params.id]);
      if (!before) throw new InputError('Variant not found.', 404);
      const size = sizeInput(req.body, before);
      if (req.body.is_default !== undefined && size.is_default) {
        await queryRun('UPDATE product_variants SET is_default = 0 WHERE product_id = ? AND id != ?;', [before.product_id, before.id]);
      }
      const others = await queryAll('SELECT * FROM product_variants WHERE product_id = ? AND id != ?;', [before.product_id, before.id]);
      validateSizes([...others, size]);
      await saveSize(queries, before.product_id, size, before, req.admin.username);
      await audit(req, queryRun, 'update_variant', size.sku);
    });
    res.json({ success: true });
  });

  app.patch('/api/admin/sets/:key', auth, async (req, res) => {
    const key = req.params.key;
    if (!Object.hasOwn(setDefaults, key)) throw new InputError('Set not found.', 404);
    const { product_ids } = record(req.body, 'Set');
    if (!Array.isArray(product_ids) || product_ids.length > 12) throw new InputError('Choose up to 12 products.');
    const ids = [...new Set(product_ids.map((id) => integer(id, 'Product ID', 1, Number.MAX_SAFE_INTEGER)))];

    await withTransaction(async ({ queryGet, queryAll, queryRun }) => {
      for (const id of ids) {
        if (!await queryGet('SELECT id FROM products WHERE id = ?;', [id])) throw new InputError('Select existing products.');
      }
      const store = await readStore(queryAll);
      await saveSetting(queryRun, 'catalog_sets', { ...store.sets, [key]: ids });
      await audit(req, queryRun, 'save_catalogue_set', key);
    });
    res.json({ success: true });
  });
}

module.exports = { listProducts, listCategories, groupProducts, addCatalogueRoutes, audit };

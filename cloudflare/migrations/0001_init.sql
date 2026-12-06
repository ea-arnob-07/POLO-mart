CREATE TABLE categories (
  slug TEXT PRIMARY KEY,
  name_bn TEXT NOT NULL,
  name_en TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name_bn TEXT NOT NULL,
  name_en TEXT NOT NULL,
  category TEXT NOT NULL,
  short_desc_bn TEXT NOT NULL,
  short_desc_en TEXT NOT NULL,
  full_desc_bn TEXT NOT NULL,
  full_desc_en TEXT NOT NULL,
  primary_image TEXT NOT NULL,
  lifestyle_image TEXT,
  badge TEXT,
  is_featured INTEGER DEFAULT 1,
  is_active INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  gallery_images TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE product_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  size_label TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  price INTEGER NOT NULL,
  regular_price INTEGER,
  stock INTEGER NOT NULL DEFAULT 0,
  sku TEXT UNIQUE NOT NULL,
  is_default INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT UNIQUE NOT NULL,
  email TEXT,
  address TEXT NOT NULL,
  delivery_zone TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT UNIQUE NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  delivery_address TEXT NOT NULL,
  delivery_zone TEXT NOT NULL,
  delivery_fee INTEGER NOT NULL,
  subtotal INTEGER NOT NULL,
  total_amount INTEGER NOT NULL,
  payment_method TEXT NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  order_status TEXT NOT NULL DEFAULT 'pending',
  order_notes TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  payment_name_bn TEXT,
  payment_name_en TEXT,
  payment_number TEXT,
  zone_name_bn TEXT,
  zone_name_en TEXT
);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  variant_id INTEGER NOT NULL,
  product_name_bn TEXT NOT NULL,
  product_name_en TEXT NOT NULL,
  size_label TEXT NOT NULL,
  unit_price INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  total_price INTEGER NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (variant_id) REFERENCES product_variants(id)
);

CREATE TABLE order_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  comment TEXT,
  created_by TEXT DEFAULT 'system',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE TABLE inventory_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variant_id INTEGER NOT NULL,
  change_type TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  previous_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL,
  reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (variant_id) REFERENCES product_variants(id)
);

CREATE TABLE admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE admin_sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  username TEXT NOT NULL,
  role TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE login_attempts (
  ip_address TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_username TEXT,
  action TEXT NOT NULL,
  details TEXT,
  ip_address TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE store_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  recipient TEXT NOT NULL,
  payload TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE INDEX idx_products_active_category ON products(is_active, category);
CREATE INDEX idx_variants_product_active ON product_variants(product_id, is_active, sort_order);
CREATE INDEX idx_orders_created_at ON orders(created_at);
CREATE INDEX idx_order_items_order ON order_items(order_id);
CREATE INDEX idx_sessions_expiry ON admin_sessions(expires_at);

INSERT INTO categories (slug, name_bn, name_en, sort_order, is_active) VALUES
  ('polo', 'পোলো', 'Polo', 0, 1),
  ('tshirt', 'টি-শার্ট', 'T-Shirts', 1, 1),
  ('pants', 'প্যান্ট', 'Pants', 2, 1),
  ('shoes', 'জুতা', 'Shoes', 3, 0),
  ('accessories', 'অ্যাকসেসরিজ', 'Accessories', 4, 1);

INSERT INTO products
  (id, slug, name_bn, name_en, category, short_desc_bn, short_desc_en, full_desc_bn, full_desc_en, primary_image, badge, is_featured, is_active)
VALUES
  (1, 'classic-navy-polo', 'ক্লাসিক নেভি পোলো', 'Classic Navy Polo', 'polo', 'টেক্সচার্ড পিকে নিট ও ক্লাসিক কলার।', 'Textured piqué knit with a classic collar.', 'নেভি রঙের শর্ট-স্লিভ পোলো। রেগুলার ফিট, বোতাম দেওয়া প্ল্যাকেট ও রিবড কাফের সঙ্গে চিনো বা জিন্সে মানিয়ে যায়।', 'A regular-fit, short-sleeve navy polo with a button placket and ribbed cuffs. Pair it with chinos or jeans.', '/assets/products/classic-navy-polo.webp', 'Polo Offer', 1, 1),
  (2, 'ivory-tipped-polo', 'আইভরি টিপড পোলো', 'Ivory Tipped Polo', 'polo', 'আইভরি পিকে পোলো, কলারে নেভি ট্রিম।', 'Ivory piqué polo with navy collar trim.', 'আইভরি রঙের এই পোলোতে কলার ও কাফে সরু নেভি ট্রিম আছে। হালকা রঙের প্যান্টের সঙ্গে পরতে পারেন।', 'An ivory polo with narrow navy tipping at the collar and cuffs. Style it with light trousers.', '/assets/products/ivory-tipped-polo.webp', 'Polo Offer', 1, 1),
  (3, 'charcoal-crew-tee', 'চারকোল ক্রু-নেক টি-শার্ট', 'Charcoal Crew-Neck Tee', 'tshirt', 'চারকোল রঙের রেগুলার-ফিট টি-শার্ট।', 'A regular-fit tee in heather charcoal.', 'গোল গলা ও ক্যাজুয়াল কাটের চারকোল টি-শার্ট। চিনো, ডেনিম বা ক্যাপের সঙ্গে প্রতিদিনের পোশাকে মানায়।', 'A charcoal crew-neck tee with a casual cut. An easy everyday match for chinos, denim, or a cap.', '/assets/products/charcoal-crew-tee.webp', 'Everyday', 0, 1),
  (4, 'sand-chinos', 'স্যান্ড চিনো প্যান্ট', 'Sand Chinos', 'pants', 'সোজা কাট ও বালুরঙা টুইল।', 'Straight-leg chinos in sand twill.', 'সোজা কাটের বালুরঙা চিনো। বেল্ট লুপ ও পাশের পকেট আছে। সাইজের সংখ্যাগুলো কোমরের ইঞ্চি মাপ নির্দেশ করে।', 'Straight-leg sand chinos with belt loops and side pockets. Sizes refer to waist measurements in inches.', '/assets/products/sand-chinos.webp', NULL, 0, 1),
  (5, 'ivory-court-sneakers', 'আইভরি কোর্ট স্নিকার্স', 'Ivory Court Sneakers', 'shoes', 'অফ-হোয়াইট লো-টপ ও হালকা গাম সোল।', 'Off-white low-tops with a light gum sole.', 'লেস-আপ, লো-টপ কোর্ট স্নিকার্স। পোলো, টি-শার্ট বা ক্যাজুয়াল প্যান্টের সঙ্গে পরতে পারেন। সাইজ EU মাপে দেওয়া।', 'Low-top lace-up court sneakers that pair with polos, tees, and casual trousers. Sizes use the EU scale.', '/assets/products/ivory-court-sneakers.webp', 'Footwear', 0, 0),
  (6, 'navy-cotton-cap', 'নেভি কটন ক্যাপ', 'Navy Cotton Cap', 'accessories', 'কার্ভড ব্রিম ও অ্যাডজাস্টেবল স্ট্র্যাপ।', 'A curved brim and an adjustable strap.', 'নেভি রঙের কটন ক্যাপ। পেছনের স্ট্র্যাপ দিয়ে ফিট ঠিক করা যায়।', 'A navy cotton cap with a curved brim and an adjustable back strap.', '/assets/products/navy-cotton-cap.webp', NULL, 0, 1),
  (7, 'brown-buckle-belt', 'ব্রাউন বাকল বেল্ট', 'Brown Buckle Belt', 'accessories', 'গাঢ় বাদামি বেল্ট, ব্রাশড মেটাল বাকল।', 'A dark brown belt with a brushed metal buckle.', 'চিনো বা জিন্সের সঙ্গে পরার গাঢ় বাদামি বেল্ট। কোমরের মাপ অনুযায়ী ইঞ্চিতে দেওয়া সাইজটি বেছে নিন।', 'A dark brown belt for chinos or denim. Choose your waist range in inches.', '/assets/products/brown-buckle-belt.webp', NULL, 0, 0);

INSERT INTO product_variants
  (product_id, size_label, sort_order, price, regular_price, stock, sku, is_default, is_active)
VALUES
  (1, 'S', 0, 650, 850, 18, 'PM-NP-S', 0, 1),
  (1, 'M', 1, 650, 850, 18, 'PM-NP-M', 1, 1),
  (1, 'L', 2, 650, 850, 18, 'PM-NP-L', 0, 1),
  (1, 'XL', 3, 650, 850, 18, 'PM-NP-XL', 0, 1),
  (1, 'XXL', 4, 650, 850, 18, 'PM-NP-XXL', 0, 1),
  (2, 'S', 0, 750, 950, 18, 'PM-IP-S', 0, 1),
  (2, 'M', 1, 750, 950, 18, 'PM-IP-M', 1, 1),
  (2, 'L', 2, 750, 950, 18, 'PM-IP-L', 0, 1),
  (2, 'XL', 3, 750, 950, 18, 'PM-IP-XL', 0, 1),
  (3, 'S', 0, 450, 550, 18, 'PM-CT-S', 0, 1),
  (3, 'M', 1, 450, 550, 18, 'PM-CT-M', 1, 1),
  (3, 'L', 2, 450, 550, 18, 'PM-CT-L', 0, 1),
  (3, 'XL', 3, 450, 550, 18, 'PM-CT-XL', 0, 1),
  (4, '28', 0, 1090, 1350, 18, 'PM-SC-28', 0, 1),
  (4, '30', 1, 1090, 1350, 18, 'PM-SC-30', 0, 1),
  (4, '32', 2, 1090, 1350, 18, 'PM-SC-32', 1, 1),
  (4, '34', 3, 1090, 1350, 18, 'PM-SC-34', 0, 1),
  (4, '36', 4, 1090, 1350, 18, 'PM-SC-36', 0, 1),
  (5, 'EU 39', 0, 1590, 1890, 18, 'PM-CS-EU39', 0, 1),
  (5, 'EU 40', 1, 1590, 1890, 18, 'PM-CS-EU40', 0, 1),
  (5, 'EU 41', 2, 1590, 1890, 18, 'PM-CS-EU41', 0, 1),
  (5, 'EU 42', 3, 1590, 1890, 18, 'PM-CS-EU42', 1, 1),
  (5, 'EU 43', 4, 1590, 1890, 18, 'PM-CS-EU43', 0, 1),
  (5, 'EU 44', 5, 1590, 1890, 18, 'PM-CS-EU44', 0, 1),
  (6, 'One size', 0, 350, 450, 18, 'PM-NC-ONESIZE', 1, 1),
  (7, '30–36', 0, 450, 550, 18, 'PM-BB-3036', 1, 1),
  (7, '36–42', 1, 450, 550, 18, 'PM-BB-3642', 0, 1);

INSERT INTO store_settings (key, value) VALUES
  ('catalog_sets', '{"bundle-duo":[1,2],"bundle-daily":[3,4,6],"bundle-complete":[1,4,6],"look-smart":[1,4],"look-weekend":[2,4],"look-city":[3,4,6]}'),
  ('polo_mart_upgrade', '1');

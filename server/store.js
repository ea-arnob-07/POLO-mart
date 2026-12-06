const copyDefaults = require('../public/store-copy');

const contactSettings = {
  contact_phone: process.env.HOTLINE_PHONE || '01711237482',
  contact_whatsapp: (process.env.WHATSAPP_PHONE || '8801711237482').replace(/\D/g, '').replace(/^01/, '8801'),
  contact_email: process.env.SUPPORT_EMAIL || 'shafiulazam7482@gmail.com',
  mobile_payment_number: process.env.MOBILE_PAYMENT_NUMBER || '01313602221',
};

const brandSettings = {
  brand_name_bn: 'POLO mart',
  brand_name_en: 'POLO mart',
  brand_slogan_bn: 'হোলসেল • আউটলেট • এক্সপোর্ট',
  brand_slogan_en: 'Wholesale • Outlet • Export',
  business_address: 'এন্ডারসন রোড, ইউজানা সেন্টার, নিচতলা, ১ম গলি, কক্সবাজার',
  business_address_en: 'Anderson Road, Ujana Center, Ground Floor, 1st Lane, Cox’s Bazar',
  facebook_url: 'https://facebook.com/ea.arnob.07',
  instagram_url: 'https://www.instagram.com/estiuk_arnob_?avpt=bGdqdDIxNmRnNzc1&utm_source=qr',
  logo: '/assets/branding/polo-mart-logo.webp',
};

const categories = [
  ['polo', 'পোলো', 'Polo'],
  ['tshirt', 'টি-শার্ট', 'T-Shirts'],
  ['pants', 'প্যান্ট', 'Pants'],
  ['shoes', 'জুতা', 'Shoes'],
  ['accessories', 'অ্যাকসেসরিজ', 'Accessories'],
];

const setDefaults = {
  'bundle-duo': ['classic-navy-polo', 'ivory-tipped-polo'],
  'bundle-daily': ['charcoal-crew-tee', 'sand-chinos', 'navy-cotton-cap'],
  'bundle-complete': ['classic-navy-polo', 'sand-chinos', 'navy-cotton-cap'],
  'look-smart': ['classic-navy-polo', 'sand-chinos'],
  'look-weekend': ['ivory-tipped-polo', 'sand-chinos'],
  'look-city': ['charcoal-crew-tee', 'sand-chinos', 'navy-cotton-cap'],
};

const mediaDefaults = {
  story: '/assets/branding/pique-detail.webp',
  'bundle-duo': '/assets/bundles/polo-duo.webp',
  'bundle-daily': '/assets/bundles/everyday-set.webp',
  'bundle-complete': '',
  'look-smart': '/assets/looks/smart-casual.webp',
  'look-weekend': '/assets/looks/weekend-polo.webp',
  'look-city': '/assets/looks/city-casual.webp',
};

const sectionDefaults = ['home', 'ticker', 'shop', 'bundles', 'wholesale', 'story', 'track']
  .map((id) => ({ id, enabled: true, background: '', alignment: 'original' }));

const themeDefaults = {
  primary: '#263f55', dark: '#182b3d', primaryLight: '#3a566e', primarySoft: '#e9eff3',
  secondary: '#853e53', secondaryDark: '#6d2e41', secondarySoft: '#f7edf0',
  accent: '#d9ad65', accentHover: '#c79a52', accentSoft: '#fdf4e5',
  background: '#faf6ee', surface: '#f5efe3', card: '#ffffff', border: '#e8decd',
  borderLight: '#f0e8da', text: '#202833', muted: '#56616c', subtle: '#687580',
  success: '#1b7a43', danger: '#c02c38', warning: '#b37400',
  font: 'original', headingFont: 'original', textSize: 16, width: 1240, radius: 14,
  columns: 'auto', spacing: 'original', heroImage: 'right', showFooter: true,
};

const announcementDefaults = {
  enabled: true,
  interval: 5,
  slides: [
    { title_bn: '', title_en: '', text_bn: 'সমগ্র বাংলাদেশে ছাড়কৃত মূল্যে পোলো টি-শার্ট কিনুন', text_en: 'Polo Shirts at Special Prices Across Bangladesh', link: '#shop' },
    { title_bn: '', title_en: '', text_bn: 'পছন্দের পোলো টি-শার্টে আকর্ষণীয় ছাড়', text_en: 'Special Prices on Polo Shirts You’ll Love', link: '#shop' },
    { title_bn: '', title_en: '', text_bn: 'সাইজ ও পণ্যের বিস্তারিত দেখে সহজেই অর্ডার করুন', text_en: 'Explore Sizes and Product Details Before Ordering', link: '#shop' },
  ],
};

function deliveryFee(value, fallback) {
  const amount = value === undefined || value === '' ? NaN : Number(value);
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : fallback;
}

const zoneDefaults = [
  { id: 'coxs_bazar', name_bn: 'কক্সবাজার শহর', name_en: 'Cox’s Bazar City', detail_bn: 'শহরের ঠিকানায় ডেলিভারি', detail_en: 'Delivery to addresses within the city', fee: 70 },
  { id: 'outside_coxs_bazar', name_bn: 'কক্সবাজার শহরের বাইরে', name_en: 'Outside Cox’s Bazar City', detail_bn: 'কুরিয়ার ডেলিভারি', detail_en: 'Courier delivery', fee: 150 },
];

const seedSettings = {
  ...brandSettings,
  ...contactSettings,
  delivery_fee_coxs_bazar: String(deliveryFee(process.env.DELIVERY_FEE_COXS_BAZAR, 70)),
  delivery_fee_outside_coxs_bazar: String(deliveryFee(process.env.DELIVERY_FEE_OUTSIDE_COXS_BAZAR, 150)),
};

const paymentDefaults = {
  cod: { name_bn: 'ক্যাশ অন ডেলিভারি', name_en: 'Cash on Delivery', enabled: true },
  bkash: { name_bn: 'bKash', name_en: 'bKash', enabled: true },
  nagad: { name_bn: 'Nagad', name_en: 'Nagad', enabled: true },
  rocket: { name_bn: 'Rocket', name_en: 'Rocket', enabled: true },
};

function parseSetting(raw, fallback) {
  if (raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function parseSections(raw) {
  const saved = parseSetting(raw, sectionDefaults);
  if (!Array.isArray(saved)) return sectionDefaults.map((section) => ({ ...section }));

  const defaults = new Map(sectionDefaults.map((section) => [section.id, section]));
  const seen = new Set();
  const sections = [];
  for (const section of saved) {
    if (!section || typeof section !== 'object' || typeof section.id !== 'string') continue;
    const fallback = defaults.get(section.id);
    if (!fallback || seen.has(section.id)) continue;
    seen.add(section.id);
    sections.push({
      ...fallback,
      enabled: typeof section.enabled === 'boolean' ? section.enabled : fallback.enabled,
      background: typeof section.background === 'string' ? section.background : fallback.background,
      alignment: ['original', 'left', 'center', 'right'].includes(section.alignment) ? section.alignment : fallback.alignment,
    });
  }
  const normalized = [...sections, ...sectionDefaults.filter(({ id }) => !seen.has(id)).map((section) => ({ ...section }))];
  const bundlesIndex = normalized.findIndex(({ id }) => id === 'bundles');
  const shopIndex = normalized.findIndex(({ id }) => id === 'shop');
  if (bundlesIndex < shopIndex) {
    const [bundles] = normalized.splice(bundlesIndex, 1);
    normalized.splice(normalized.findIndex(({ id }) => id === 'shop') + 1, 0, bundles);
  }
  return normalized;
}

function parseCopy(raw) {
  const saved = parseSetting(raw, {});
  return Object.fromEntries(['bn', 'en'].map((lang) => {
    const values = saved && saved[lang] && typeof saved[lang] === 'object' && !Array.isArray(saved[lang])
      ? Object.entries(saved[lang])
      : [];
    return [lang, Object.fromEntries(values.filter(([key, value]) => Object.hasOwn(copyDefaults[lang], key) && typeof value === 'string'))];
  }));
}

async function readStore(queryAll, includeRevisions = false) {
  const rows = await queryAll('SELECT key, value FROM store_settings;');
  const raw = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
  const scalar = Object.fromEntries(Object.entries(seedSettings).map(([key, value]) => [key, raw[key] ?? value]));
  const delivery = parseSetting(raw.delivery, {
    free: false,
    zones: zoneDefaults.map((zone) => ({ ...zone, enabled: true, fee: deliveryFee(scalar['delivery_fee_' + zone.id], zone.fee) })),
  });
  const payments = parseSetting(raw.payments, Object.fromEntries(Object.entries(paymentDefaults).map(([key, method]) => [
    key, { ...method, number: key === 'cod' ? '' : scalar.mobile_payment_number },
  ])));

  const receivingNumbers = new Set(Object.values(payments).filter(({ enabled, number }) => enabled && number).map(({ number }) => number));
  return {
    ...scalar,
    mobile_payment_number: receivingNumbers.size === 1 ? receivingNumbers.values().next().value : '',
    delivery,
    ...Object.fromEntries(delivery.zones.map((zone) => ['delivery_fee_' + zone.id, String(delivery.free ? 0 : zone.fee)])),
    payments,
    announcement: parseSetting(raw.announcement, announcementDefaults),
    theme: parseSetting(raw.theme, themeDefaults),
    sections: parseSections(raw.sections),
    media: parseSetting(raw.media, mediaDefaults),
    copy: parseCopy(raw.copy),
    sets: parseSetting(raw.catalog_sets, {}),
    ...(includeRevisions ? { revisions: { website: Number(raw.website_revision ?? 0), payments: Number(raw.payment_revision ?? 0) } } : {}),
  };
}

function storeText(store, lang, key, params = {}) {
  const value = store.copy[lang]?.[key] ?? copyDefaults[lang]?.[key] ?? '';
  return value.replace(/\{([a-z_]+)\}/g, (token, name) =>
    name === 'brand' ? store['brand_name_' + lang] : params[name] ?? token
  );
}

async function saveSetting(queryRun, key, value) {
  await queryRun(`
    INSERT INTO store_settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP;
  `, [key, typeof value === 'string' ? value : JSON.stringify(value)]);
}

module.exports = {
  readStore, saveSetting, storeText, seedSettings, brandSettings, categories, setDefaults,
  themeDefaults, sectionDefaults, mediaDefaults, paymentDefaults, zoneDefaults, copyDefaults,
};

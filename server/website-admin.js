const express = require('express');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { queryAll, withTransaction, hashPassword, verifyPassword } = require('./db');
const { readStore, saveSetting, brandSettings, themeDefaults, sectionDefaults, mediaDefaults, paymentDefaults, copyDefaults } = require('./store');
const { audit } = require('./catalog-admin');
const { InputError, record, string, integer, flag, slug, webLink, imageUrl, phone } = require('./validation');

const FONT_OPTIONS = ['original', 'system', 'serif', 'outfit'];
const imageTypes = {
  'image/png': { extension: 'png', valid: (data) => data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && data.toString('ascii', 12, 16) === 'IHDR' },
  'image/jpeg': { extension: 'jpg', valid: (data) => data[0] === 255 && data[1] === 216 && data[2] === 255 },
  'image/webp': { extension: 'webp', valid: (data) => data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP' },
};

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
  if (!Array.isArray(value) || value.length !== sectionDefaults.length) throw new InputError('Supply the complete section layout.');
  const known = new Set(sectionDefaults.map(({ id }) => id));
  return value.map((item) => {
    const { id, enabled, background, alignment } = record(item, 'Section');
    if (!known.delete(id)) throw new InputError('Use each storefront section once.');
    return { id, enabled: flag(enabled, 'Section visibility'), background: color(background || '', id, true),
      alignment: choice(alignment ?? 'original', ['original', 'left', 'center', 'right'], 'heading alignment') };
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
      id: slug(zone.id || randomUUID(), 'area code', /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/),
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
  ...Object.fromEntries(Object.keys(brandSettings).map((key) => [key, (value) => string(value, key, key.startsWith('business_address') ? 500 : 100)])),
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
    return Object.fromEntries(Object.keys(mediaDefaults).map((key) => [key, imageUrl(input[key] ?? mediaDefaults[key], key)]));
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
  if (!Object.values(methods).some(({ enabled }) => enabled)) throw new InputError('Keep at least one payment method enabled.');
  return methods;
}

async function revision(queryGet, key) {
  return Number((await queryGet('SELECT value FROM store_settings WHERE key = ?;', [key]))?.value ?? 0);
}

async function checkRevision(queryGet, key, expected) {
  const current = await revision(queryGet, key);
  if (expected !== current) throw new InputError('These settings changed in another session. Reload the page and apply your changes again.', 409);
  return current + 1;
}

function addWebsiteRoutes(app, auth, { uploadDirectory, checkPassword, newSession }) {
  app.get('/api/admin/website', auth, async (req, res) => {
    const { revisions, ...settings } = await readStore(queryAll, true);
    res.json({ settings, copyDefaults, themeDefaults, revisions });
  });

  app.patch('/api/admin/website', auth, async (req, res) => {
    const { changes, revision: expected } = record(req.body, 'Settings');
    const fields = Object.entries(record(changes, 'Website changes')).map(([key, value]) => {
      if (!Object.hasOwn(websiteFields, key)) throw new InputError('This website field is unavailable.');
      return [key, websiteFields[key](value)];
    });
    if (fields.length === 0) throw new InputError('Choose a setting to update.');

    const result = await withTransaction(async ({ queryGet, queryAll, queryRun }) => {
      const next = await checkRevision(queryGet, 'website_revision', expected);
      for (const [key, value] of fields) await saveSetting(queryRun, key, value);
      await saveSetting(queryRun, 'website_revision', next);
      await audit(req, queryRun, 'save_website', fields.map(([key]) => key).join(', '));
      return { revision: next, settings: await readStore(queryAll) };
    });
    res.json({ success: true, ...result });
  });

  app.patch('/api/admin/payments', auth, async (req, res) => {
    if (req.admin.role !== 'superadmin') throw new InputError('A store owner account is required.', 403);
    const { payments, revision: expected, password } = record(req.body, 'Payment settings');
    const methods = validatePayments(payments);
    const nextRevision = await withTransaction(async ({ queryGet, queryRun }) => {
      await checkPassword(req, queryGet, password);
      const next = await checkRevision(queryGet, 'payment_revision', expected);
      await saveSetting(queryRun, 'payments', methods);
      await saveSetting(queryRun, 'payment_revision', next);
      await audit(req, queryRun, 'save_payment_settings', 'Mobile payment and COD settings updated');
      return next;
    });
    res.json({ success: true, revision: nextRevision, payments: methods });
  });

  app.post('/api/admin/password', auth, async (req, res) => {
    const { password, new_password } = record(req.body, 'Password change');
    if (typeof new_password !== 'string' || new_password.length < 12 || new_password.length > 128) {
      throw new InputError('Use 12 to 128 characters for the new password.');
    }

    const admin = await withTransaction(async ({ queryGet, queryRun }) => {
      const user = await checkPassword(req, queryGet, password);
      if (verifyPassword(new_password, user.password_hash, user.salt)) throw new InputError('Choose a different password.');
      const { hash, salt } = hashPassword(new_password);
      await queryRun('UPDATE admin_users SET password_hash = ?, salt = ? WHERE id = ?;', [hash, salt, user.id]);
      await audit(req, queryRun, 'change_admin_password', 'Other sessions signed out');
      return user;
    });
    newSession(res, admin);
    res.json({ success: true });
  });

  app.post('/api/admin/images', auth, express.raw({ type: Object.keys(imageTypes), limit: '5mb' }), async (req, res) => {
    const type = req.get('content-type')?.split(';')[0];
    const format = Object.hasOwn(imageTypes, type) ? imageTypes[type] : null;
    if (!format || !Buffer.isBuffer(req.body) || req.body.length < 24 || !format.valid(req.body)) {
      throw new InputError('Upload a JPG, PNG or WebP image up to 5 MB.');
    }
    const name = `${randomUUID()}.${format.extension}`;
    await fs.mkdir(uploadDirectory, { recursive: true });
    await fs.writeFile(path.join(uploadDirectory, name), req.body, { flag: 'wx' });
    res.status(201).json({ url: '/uploads/' + name });
  });
}

module.exports = { addWebsiteRoutes };

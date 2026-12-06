const websiteEditor = { panel: 'branding' };
const sectionLabels = {
  home: 'মূল ব্যানার', ticker: 'অফারের স্ট্রিপ', bundles: 'কম্বো অফার', shop: 'পণ্য তালিকা',
  wholesale: 'আউটলেট ও পাইকারি', story: 'আমাদের কথা',
  track: 'অর্ডার ট্র্যাকিং',
};
const colorLabels = {
  primary: 'মূল রং', dark: 'গাঢ় মূল রং', primaryLight: 'হালকা মূল রং', primarySoft: 'নরম মূল রং',
  secondary: 'দ্বিতীয় রং', secondaryDark: 'গাঢ় দ্বিতীয় রং', secondarySoft: 'নরম দ্বিতীয় রং',
  accent: 'হাইলাইট', accentHover: 'হাইলাইট হোভার', accentSoft: 'হালকা হাইলাইট',
  background: 'পেজের পটভূমি', surface: 'দ্বিতীয় পটভূমি', card: 'কার্ড', border: 'বর্ডার',
  borderLight: 'হালকা বর্ডার', text: 'মূল লেখা', muted: 'দ্বিতীয় লেখা', subtle: 'হালকা লেখা',
  success: 'সফল স্ট্যাটাস', danger: 'ত্রুটি', warning: 'সতর্কতা',
};
const fonts = [['original', 'আগের ফন্ট'], ['system', 'সিস্টেম ফন্ট'], ['serif', 'Serif'], ['outfit', 'Outfit']];
const paymentLabels = { cod: 'Cash on Delivery', bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket' };

async function initWebsiteEditor() {
  const root = byId('website-editor');
  root.textContent = 'ওয়েবসাইট সেটিংস লোড হচ্ছে…';
  try {
    const data = await adminApi('/api/admin/website');
    Object.assign(websiteEditor, data);
    applyAdminBrand(data.settings);
    byId('website-editor-nav').onclick = (event) => {
      const button = event.target.closest('[data-website-panel]');
      if (!button || button.dataset.websitePanel === websiteEditor.panel) return;
      websiteEditor.panel = button.dataset.websitePanel;
      renderWebsitePanel();
    };
    renderWebsitePanel();
  } catch (error) {
    root.textContent = error.message;
  }
}

function renderWebsitePanel() {
  const root = byId('website-editor');
  const panel = websiteEditor.panel;
  byId('website-editor-nav').querySelectorAll('button').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.websitePanel === panel);
  });
  websitePanels[panel](root, websiteEditor.settings);
}

function websiteForm(root, title, body, label = 'সেটিংস সেভ করুন') {
  root.innerHTML = `<form class="editor-card editor-form">
    <div class="editor-heading"><h2>${escapeHtml(title)}</h2></div>
    ${body}
    ${saveActions(label)}
  </form>`;
  return root.firstElementChild;
}

async function saveWebsite(changes) {
  const { revision, settings } = await adminApi('/api/admin/website', {
    method: 'PATCH', body: { changes, revision: websiteEditor.revisions.website },
  });
  websiteEditor.revisions.website = revision;
  websiteEditor.settings = settings;
  applyAdminBrand(settings);
}

function brandingPanel(root, settings) {
  const labels = {
    brand_name_bn: 'দোকানের নাম (বাংলা)', brand_name_en: 'দোকানের নাম (English)',
    brand_slogan_bn: 'ট্যাগলাইন (বাংলা)', brand_slogan_en: 'ট্যাগলাইন (English)',
    contact_phone: 'হটলাইন', contact_email: 'ইমেইল',
    business_address: 'দোকানের ঠিকানা (বাংলা)', business_address_en: 'দোকানের ঠিকানা (English)',
    facebook_url: 'Facebook লিংক', instagram_url: 'Instagram লিংক',
  };
  const form = websiteForm(root, 'ব্র্যান্ড ও যোগাযোগ', `
    ${imageField('স্টোরের লোগো', 'logo', settings.logo, true)}
    <div class="editor-grid">
      ${Object.entries(labels).map(([key, label]) => textField(label, key, settings[key], {
        required: !key.endsWith('_url'),
        maxlength: key.includes('address') ? 500 : key.endsWith('_url') ? 600 : 100,
        type: key === 'contact_email' ? 'email' : key.endsWith('_url') ? 'url' : 'text',
      })).join('')}
    </div>`);
  bindImageFields(form);
  bindEditorSave(form, () => saveWebsite(Object.fromEntries(new FormData(form))));
}

function orderControls(remove = true) {
  return `<div class="editor-row-actions">
    <button type="button" class="editor-text-button" data-row-action="up" aria-label="উপরে নিন">↑</button>
    <button type="button" class="editor-text-button" data-row-action="down" aria-label="নিচে নিন">↓</button>
    ${remove ? '<button type="button" class="editor-text-button" data-row-action="remove">সরান</button>' : ''}
  </div>`;
}

function bindRows(form, markup, limit) {
  const list = form.querySelector('[data-editor-rows]');
  form.addEventListener('click', (event) => {
    const button = event.target.closest('[data-row-action]');
    if (!button) return;
    const row = button.closest('.editor-row');
    const action = button.dataset.rowAction;
    if (action === 'add' && list.childElementCount < limit) {
      list.insertAdjacentHTML('beforeend', markup());
      list.lastElementChild.querySelector('input')?.focus();
    } else if (action === 'remove') row.remove();
    else if (action === 'up' && row.previousElementSibling) {
      row.previousElementSibling.before(row);
      button.focus();
    } else if (action === 'down' && row.nextElementSibling) {
      row.nextElementSibling.after(row);
      button.focus();
    }
  });
  return list;
}

function rowData(row) {
  return Object.fromEntries(Array.from(row.querySelectorAll('input[name], select[name]'), (input) => [
    input.name, input.type === 'checkbox' ? input.checked : input.value,
  ]));
}

function slideRow(slide = {}) {
  return `<div class="editor-row">
    <div class="editor-grid">
      ${textField('ছোট শিরোনাম (বাংলা)', 'title_bn', slide.title_bn, { maxlength: 50 })}
      ${textField('ছোট শিরোনাম (English)', 'title_en', slide.title_en, { maxlength: 50 })}
      ${textField('ঘোষণার লেখা (বাংলা)', 'text_bn', slide.text_bn, { maxlength: 130, required: true })}
      ${textField('ঘোষণার লেখা (English)', 'text_en', slide.text_en, { maxlength: 130 })}
      ${textField('স্লাইডের লিংক', 'link', slide.link, { maxlength: 600, placeholder: '#shop অথবা HTTPS লিংক' })}
    </div>
    ${orderControls()}
  </div>`;
}

function announcementPanel(root, settings) {
  const config = settings.announcement;
  const form = websiteForm(root, 'WhatsApp ও ওপরের ঘোষণা', `
    <div class="editor-grid">
      ${textField('WhatsApp নম্বর', 'contact_whatsapp', settings.contact_whatsapp, { required: true, type: 'tel', maxlength: 30 })}
      ${textField('প্রতি স্লাইডের সময় (সেকেন্ড)', 'interval', config.interval, { type: 'number', min: 3, max: 30, required: true })}
    </div>
    ${checkField('ওপরের বার দেখান', 'announcement_enabled', config.enabled)}
    <div class="editor-heading"><h3>ঘোষণার স্লাইড</h3><button type="button" class="btn-secondary" data-row-action="add">স্লাইড যোগ করুন</button></div>
    <div data-editor-rows class="editor-rows">${config.slides.map(slideRow).join('')}</div>`);
  const rows = bindRows(form, slideRow, 12);
  bindEditorSave(form, async () => {
    await saveWebsite({
      contact_whatsapp: form.elements.contact_whatsapp.value,
      announcement: {
        enabled: form.elements.announcement_enabled.checked,
        interval: Number(form.elements.interval.value),
        slides: Array.from(rows.children, rowData),
      },
    });
    form.elements.contact_whatsapp.value = websiteEditor.settings.contact_whatsapp;
  });
}

function sectionRow(section) {
  if (!section) return '';
  return `<div class="editor-row section-layout-row" data-section="${section.id}">
    <strong>${escapeHtml(sectionLabels[section.id])}</strong>
    ${checkField('দেখান', 'enabled', section.enabled)}
    ${textField('পটভূমির রং', 'section_background', section.background, { maxlength: 7, placeholder: 'ডিফল্ট / #faf6ee' })}
    ${selectField('শিরোনামের অবস্থান', 'alignment', section.alignment, [
      ['original', 'আগের মতো'], ['left', 'বামে'], ['center', 'মাঝে'], ['right', 'ডানে'],
    ])}
    ${orderControls(false)}
  </div>`;
}

function designPanel(root, settings) {
  const theme = settings.theme;
  const form = websiteForm(root, 'ডিজাইন ও সেকশন', `
    <div class="editor-grid layout-fields">
      ${selectField('সাধারণ লেখার ফন্ট', 'font', theme.font, fonts)}
      ${selectField('শিরোনামের ফন্ট', 'headingFont', theme.headingFont, fonts)}
      ${textField('লেখার সাইজ (px)', 'textSize', theme.textSize, { type: 'number', min: 12, max: 22, required: true })}
      ${textField('সর্বোচ্চ পেজ প্রস্থ (px)', 'width', theme.width, { type: 'number', min: 900, max: 1650, required: true })}
      ${textField('কার্ডের কোণা (px)', 'radius', theme.radius, { type: 'number', min: 0, max: 32, required: true })}
      ${selectField('ডেস্কটপে ক্যাটালগ কলাম', 'columns', theme.columns, [['auto', 'স্বয়ংক্রিয়'], ...['2', '3', '4', '5'].map((value) => [value, value])])}
      ${selectField('সেকশনের ফাঁক', 'spacing', theme.spacing, [['original', 'আগের মতো'], ['compact', 'কম'], ['wide', 'বেশি']])}
      ${selectField('মূল ব্যানারে ছবির অবস্থান', 'heroImage', theme.heroImage, [['right', 'ডানে'], ['left', 'বামে']])}
    </div>
    ${checkField('ফুটার দেখান', 'showFooter', theme.showFooter)}
    <div class="editor-heading"><h3>ওয়েবসাইটের রং</h3><button type="button" class="btn-secondary" id="reset-theme">ডিফল্ট রং ও মাপ</button></div>
    <div class="editor-color-grid">${Object.entries(colorLabels).map(([key, label]) => textField(label, key, theme[key], { type: 'color' })).join('')}</div>
    <div class="editor-heading"><h3>সেকশনের ক্রম ও দৃশ্যমানতা</h3></div>
    <div data-editor-rows class="editor-rows">${settings.sections.map(sectionRow).join('')}</div>`);
  const list = bindRows(form, sectionRow);
  byId('reset-theme').addEventListener('click', () => {
    for (const [key, value] of Object.entries(websiteEditor.themeDefaults)) {
      const field = form.elements[key];
      if (field.type === 'checkbox') field.checked = value;
      else field.value = value;
    }
  });
  bindEditorSave(form, () => {
    const theme = Object.fromEntries(new FormData(form));
    theme.showFooter = form.elements.showFooter.checked;
    const sections = Array.from(list.children, (row) => {
      const { enabled, section_background, alignment } = rowData(row);
      return { id: row.dataset.section, enabled, background: section_background, alignment };
    });
    return saveWebsite({ theme, sections });
  });
}

function mediaPanel(root, settings) {
  const media = settings.media;
  const form = websiteForm(root, 'ওয়েবসাইটের ছবি', `
    <p class="editor-hint">কম্বো বা লুকের ছবির ঘর ফাঁকা রাখলে সেটে থাকা পণ্যের ছবি দেখাবে।</p>
    <div class="editor-grid">
      ${imageField('আমাদের কথা', 'story', media.story)}
      ${Object.entries(setLabels).map(([key, label]) => imageField(label, key, media[key])).join('')}
    </div>`);
  bindImageFields(form);
  bindEditorSave(form, () => saveWebsite({ media: Object.fromEntries(new FormData(form)) }));
}

function copyPanel(root, settings) {
  const { copyDefaults } = websiteEditor;
  const keys = Object.keys(copyDefaults.en);
  const form = websiteForm(root, 'ওয়েবসাইটের লেখা', `
    <p class="editor-hint">অনুবাদ, বাটন, নীতিমালা, checkout ও SEO লেখা বদলান। {brand}, {count} বা {payment_methods}-এর মতো চিহ্নে সংশ্লিষ্ট তথ্য নিজে বসবে।</p>
    ${textField('লেখা খুঁজুন', 'copy_search', '', { type: 'search', placeholder: 'যেমন অফার, checkout, refund, SEO' })}
    <div class="editor-copy-list">${keys.map((key) => `
      <details class="editor-row editor-copy-row" data-copy-key="${escapeHtml(key)}">
        <summary><span>${escapeHtml((settings.copy.bn[key] ?? copyDefaults.bn[key]).slice(0, 125))}</span>
          <small>${escapeHtml(key.replaceAll('_', ' '))}</small></summary>
        <div class="editor-grid">
          ${textArea('বাংলা', 'bn:' + key, settings.copy.bn[key] ?? copyDefaults.bn[key])}
          ${textArea('English', 'en:' + key, settings.copy.en[key] ?? copyDefaults.en[key])}
        </div>
        <button type="button" class="editor-text-button" data-restore-copy>ডিফল্ট লেখা ফেরত আনুন</button>
      </details>`).join('')}</div>`);
  const search = form.elements.copy_search;
  search.addEventListener('input', () => {
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    for (const row of form.querySelectorAll('[data-copy-key]')) {
      const key = row.dataset.copyKey;
      const phrases = [key.replaceAll('_', ' '), form.elements['bn:' + key].value, form.elements['en:' + key].value]
        .join(' ').toLowerCase();
      row.hidden = !words.every((word) => phrases.includes(word));
    }
  });
  form.addEventListener('click', (event) => {
    if (!event.target.closest('[data-restore-copy]')) return;
    const key = event.target.closest('[data-copy-key]').dataset.copyKey;
    for (const lang of ['bn', 'en']) form.elements[lang + ':' + key].value = copyDefaults[lang][key];
  });
  bindEditorSave(form, async () => {
    const copy = { bn: {}, en: {} };
    for (const key of keys) {
      for (const lang of ['bn', 'en']) {
        const value = form.elements[lang + ':' + key].value.trim();
        if (value !== copyDefaults[lang][key]) copy[lang][key] = value;
      }
    }
    await saveWebsite({ copy });
    for (const row of form.querySelectorAll('[data-copy-key]')) {
      const key = row.dataset.copyKey;
      row.querySelector('summary span').textContent = form.elements['bn:' + key].value.slice(0, 125);
    }
  });
}

function zoneRow(zone = {}) {
  return `<div class="editor-row" data-zone-id="${escapeHtml(zone.id || '')}">
    <div class="editor-grid">
      ${textField('এলাকার নাম (বাংলা)', 'name_bn', zone.name_bn, { required: true, maxlength: 100 })}
      ${textField('এলাকার নাম (English)', 'name_en', zone.name_en, { maxlength: 100 })}
      ${textField('ডেলিভারি বিবরণ (বাংলা)', 'detail_bn', zone.detail_bn, { maxlength: 300 })}
      ${textField('ডেলিভারি বিবরণ (English)', 'detail_en', zone.detail_en, { maxlength: 300 })}
      ${textField('ডেলিভারি চার্জ (৳)', 'fee', zone.fee ?? 0, { min: 0, max: 1000000, type: 'number', required: true })}
    </div>
    ${checkField('চেকআউটে দেখান', 'enabled', zone.enabled ?? true)}
    ${orderControls()}
  </div>`;
}

function deliveryPanel(root, settings) {
  const form = websiteForm(root, 'ডেলিভারি এলাকা ও চার্জ', `
    ${checkField('সব এলাকায় ফ্রি ডেলিভারি', 'free_delivery', settings.delivery.free)}
    <p class="editor-hint">শুধু একটি এলাকায় ফ্রি ডেলিভারি দিতে সেই এলাকার চার্জ ০ করুন।</p>
    <div class="editor-heading"><h3>ডেলিভারি এলাকা</h3><button type="button" class="btn-secondary" data-row-action="add">এলাকা যোগ করুন</button></div>
    <div data-editor-rows class="editor-rows">${settings.delivery.zones.map(zoneRow).join('')}</div>`);
  const list = bindRows(form, zoneRow, 20);
  bindEditorSave(form, async () => {
    await saveWebsite({ delivery: {
      free: form.elements.free_delivery.checked,
      zones: Array.from(list.children, (row) => ({ id: row.dataset.zoneId, ...rowData(row) })),
    } });
    websiteEditor.settings.delivery.zones.forEach((zone, index) => { list.children[index].dataset.zoneId = zone.id; });
  });
}

function paymentsPanel(root, settings) {
  const accessAuthMode = document.querySelector('meta[name="admin-auth-mode"]')?.content === 'cloudflare-access';
  if (currentAdminUser.role !== 'superadmin') {
    root.textContent = 'পেমেন্ট পরিবর্তনের অধিকার স্টোরের মালিকের অ্যাকাউন্টে আছে।';
    return;
  }
  const form = websiteForm(root, 'পেমেন্টের নাম ও নম্বর', `
    <p class="editor-hint">গ্রাহক checkout-এ এই নাম ও নম্বর দেখবেন।</p>
    <div class="editor-grid">${Object.entries(settings.payments).map(([id, method]) => `
      <fieldset class="editor-row" data-method-id="${escapeHtml(id)}">
        <legend>${escapeHtml(paymentLabels[id])}</legend>
        ${checkField('চেকআউটে চালু', 'enabled', method.enabled)}
        ${textField('দেখানো নাম (বাংলা)', 'name_bn', method.name_bn, { required: true, maxlength: 75 })}
        ${textField('দেখানো নাম (English)', 'name_en', method.name_en, { maxlength: 75 })}
        ${id === 'cod' ? '' : textField('গ্রহণকারী অ্যাকাউন্ট নম্বর', 'number', method.number, { maxlength: 30, type: 'tel' })}
      </fieldset>`).join('')}</div>
    ${accessAuthMode ? '' : textField('বর্তমান পাসওয়ার্ড', 'password', '', { type: 'password', required: true, maxlength: 128 })}`,
    'পেমেন্ট সেটিংস সেভ করুন');
  if (!accessAuthMode) form.elements.password.autocomplete = 'current-password';
  bindEditorSave(form, async () => {
    const payments = Object.fromEntries(Array.from(form.querySelectorAll('[data-method-id]'), (row) => [row.dataset.methodId, rowData(row)]));
    const { revision, payments: saved } = await adminApi('/api/admin/payments', {
      method: 'PATCH', body: {
        payments,
        revision: websiteEditor.revisions.payments,
        ...(accessAuthMode ? {} : { password: form.elements.password.value }),
      },
    });
    websiteEditor.settings.payments = saved;
    websiteEditor.revisions.payments = revision;
    for (const row of form.querySelectorAll('[data-method-id]')) {
      const number = row.querySelector('[name=number]');
      if (number) number.value = saved[row.dataset.methodId].number;
    }
    if (!accessAuthMode) form.elements.password.value = '';
  });
}

function accountPanel(root) {
  const accessAuthMode = document.querySelector('meta[name="admin-auth-mode"]')?.content === 'cloudflare-access';
  if (accessAuthMode) {
    root.innerHTML = `
      <section class="editor-panel">
        <h3>অ্যাডমিন অ্যাক্সেস</h3>
        <p class="editor-hint">এই স্টোর Cloudflare Access দিয়ে সুরক্ষিত। অ্যাডমিনের ইমেইল ও অ্যাক্সেস নীতি Cloudflare Zero Trust ড্যাশবোর্ড থেকে পরিচালনা করুন।</p>
        <a href="https://one.dash.cloudflare.com/" target="_blank" rel="noopener noreferrer">Cloudflare Access খুলুন</a>
      </section>`;
    return;
  }
  const form = websiteForm(root, 'অ্যাডমিন পাসওয়ার্ড', `
    <p class="editor-hint">নতুন পাসওয়ার্ডে অন্তত ১২ অক্ষর দিন। সেভ করলে অন্য অ্যাডমিন সেশনগুলো সাইন আউট হবে।</p>
    <div class="editor-grid">
      ${textField('বর্তমান পাসওয়ার্ড', 'password', '', { type: 'password', required: true, maxlength: 128 })}
      ${textField('নতুন পাসওয়ার্ড', 'new_password', '', { type: 'password', required: true, maxlength: 128 })}
      ${textField('নতুন পাসওয়ার্ড আবার লিখুন', 'confirmation', '', { type: 'password', required: true, maxlength: 128 })}
    </div>`, 'পাসওয়ার্ড বদলান');
  form.elements.password.autocomplete = 'current-password';
  form.elements.new_password.autocomplete = 'new-password';
  form.elements.confirmation.autocomplete = 'new-password';
  form.elements.new_password.minLength = 12;
  bindEditorSave(form, async () => {
    const password = form.elements.password.value;
    const new_password = form.elements.new_password.value;
    if (form.elements.confirmation.value !== new_password) throw new Error('দুইবার একই নতুন পাসওয়ার্ড লিখুন।');
    await adminApi('/api/admin/password', { method: 'POST', body: { password, new_password } });
    form.reset();
  });
}

const websitePanels = {
  branding: brandingPanel, announcement: announcementPanel, design: designPanel, media: mediaPanel,
  copy: copyPanel, delivery: deliveryPanel, payments: paymentsPanel, account: accountPanel,
};

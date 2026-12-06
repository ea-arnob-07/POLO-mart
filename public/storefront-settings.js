const themeColors = {
  primary: '--c-forest-green', dark: '--c-forest-dark', primaryLight: '--c-forest-light', primarySoft: '--c-forest-soft',
  secondary: '--c-maroon', secondaryDark: '--c-maroon-dark', secondarySoft: '--c-maroon-soft',
  accent: '--c-gold', accentHover: '--c-gold-hover', accentSoft: '--c-gold-light',
  background: '--c-cream', surface: '--c-cream-surface', card: '--c-cream-card',
  border: '--c-border', borderLight: '--c-border-light',
  text: '--c-text-primary', muted: '--c-text-secondary', subtle: '--c-text-muted',
  success: '--c-success', danger: '--c-danger', warning: '--c-warning',
};

const storeFonts = {
  system: "system-ui, 'Hind Siliguri', sans-serif",
  serif: "Georgia, 'Hind Siliguri', serif",
  outfit: "'Outfit', 'Hind Siliguri', sans-serif",
};

const mobilePaymentBrands = {
  bkash: { logo: '/assets/payments/bkash.svg', names: ['bkash', 'বিকাশ'] },
  nagad: { logo: '/assets/payments/nagad.png', names: ['nagad', 'নগদ'] },
  rocket: { logo: '/assets/payments/rocket.svg', names: ['rocket', 'রকেট'] },
};

function brandName() {
  return state.settings['brand_name_' + state.lang] || 'POLO mart';
}

function paymentMethods() {
  return Object.entries(state.settings.payments || {}).filter(([, method]) => method.enabled);
}

function deliveryZones() {
  return (state.settings.delivery?.zones || []).filter((zone) => zone.enabled);
}

function zoneFee(zone = state.selectedZone) {
  if (state.settings.delivery?.free) return 0;
  return deliveryZones().find(({ id }) => id === zone)?.fee ?? 0;
}

function feeLabel(fee) {
  return fee === 0 ? t('free_delivery_label') : money(fee);
}

function methodName(method, order) {
  const name = 'name_' + state.lang;
  return order?.['payment_' + name] || state.settings.payments?.[method]?.[name] || method;
}

function categoryName(code, language = state.lang) {
  return state.settings.categories?.find(({ slug }) => slug === code)?.['name_' + language] || code;
}

function renderCategories() {
  const categories = state.settings.categories || [];
  if (state.currentCategory !== 'all' && !categories.some(({ slug }) => slug === state.currentCategory)) state.currentCategory = 'all';
  byId('catalogue-tabs').replaceChildren(...[
    { slug: 'all', ['name_' + state.lang]: t('tab_all') },
    ...categories,
  ].map((category) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tab-btn';
    button.dataset.cat = category.slug;
    button.textContent = category['name_' + state.lang];
    const active = state.currentCategory === category.slug;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
    return button;
  }));

  const footer = byId('footer-category-links');
  const tracking = byId('footer-track-link');
  footer.replaceChildren(...categories.map(({ slug }) => {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = '#shop';
    link.dataset.category = slug;
    link.textContent = categoryName(slug);
    item.append(link);
    return item;
  }), tracking);
  const hasShop = state.settings.sections?.find(({ id }) => id === 'shop')?.enabled ?? true;
  document.querySelectorAll('[data-category]').forEach((link) => {
    link.hidden = !hasShop || !categories.some(({ slug }) => slug === link.dataset.category);
  });
}

function updateBrand() {
  const settings = state.settings;
  const name = brandName();
  document.title = t('meta_title');
  document.querySelectorAll('[data-meta]').forEach((element) => {
    const key = element.dataset.meta;
    if (key === 'logo') {
      if (!settings.logo) return;
      if (element.tagName === 'LINK') element.href = settings.logo;
      else element.content = settings.logo;
    } else element.content = t(key);
  });
  document.querySelectorAll('[data-brand-name]').forEach((element) => { element.textContent = name; });
  document.querySelectorAll('[data-brand-slogan]').forEach((element) => {
    if (settings['brand_slogan_' + state.lang] !== undefined) element.textContent = settings['brand_slogan_' + state.lang];
  });
  document.querySelectorAll('[data-brand-logo]').forEach((img) => {
    if (settings.logo) img.src = settings.logo;
    img.alt = name;
  });
  byId('brand-home-link').setAttribute('aria-label', name);
  byId('brand-home-link').href = byId('home').hidden ? '/#shop' : '#home';

  document.querySelectorAll('[data-store-address]').forEach((element) => {
    const address = isBn() ? settings.business_address : settings.business_address_en;
    if (address) element.textContent = address;
  });
  document.querySelectorAll('[data-store-social]').forEach((link) => {
    const url = settings[link.dataset.storeSocial];
    if (url === undefined) return;
    link.hidden = !url;
    if (url) link.href = url;
  });
  const story = document.querySelector('[data-story-image]');
  if (settings.media) {
    story.hidden = !settings.media.story;
    if (settings.media.story) story.src = settings.media.story;
    story.alt = name;
  }
}

function applyStoreLayout() {
  const { theme, sections } = state.settings;
  if (!theme || !sections) return;
  const body = document.body;
  Object.entries(themeColors).forEach(([key, variable]) => body.style.setProperty(variable, theme[key]));
  const root = document.documentElement;
  root.style.fontSize = `${theme.textSize}px`;
  body.style.setProperty('--store-width', `${theme.width}px`);
  body.style.setProperty('--radius-md', `${theme.radius}px`);
  body.style.setProperty('--radius-sm', `${Math.max(0, theme.radius - 6)}px`);
  body.style.setProperty('--radius-lg', `${theme.radius + 6}px`);
  body.style.setProperty('--store-columns', theme.columns);
  body.style.setProperty('--font-bn', storeFonts[theme.font] || '');
  body.style.setProperty('--font-serif', storeFonts[theme.headingFont] || '');
  body.dataset.heroImage = theme.heroImage;
  body.dataset.columns = theme.columns;
  body.dataset.spacing = theme.spacing;
  byId('contact').hidden = !theme.showFooter;

  const markers = sections.map(({ id, enabled, background, alignment }) => {
    const section = byId(id);
    section.hidden = !enabled;
    section.style.background = background;
    section.dataset.alignment = alignment;
    return section;
  });
  byId('store-sections-end').before(...markers);
  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    const section = sections.find(({ id }) => link.getAttribute('href') === '#' + id);
    if (section && !link.hasAttribute('data-category') && link.id !== 'brand-home-link' && !link.hasAttribute('data-announcement-link')) link.hidden = !section.enabled;
    if (link.getAttribute('href') === '#contact') link.hidden = !theme.showFooter;
  });
}

function renderCheckoutOptions() {
  const zones = deliveryZones();
  if (!zones.some(({ id }) => id === state.selectedZone)) state.selectedZone = zones[0]?.id;
  byId('delivery-zone-options').innerHTML = zones.map((zone) => {
    const checked = zone.id === state.selectedZone;
    return `<label class="radio-card-label${checked ? ' selected' : ''}">
      <input type="radio" name="delivery_zone" value="${escapeHtml(zone.id)}"${checked ? ' checked' : ''}>
      <span class="radio-title">${escapeHtml(zone['name_' + state.lang])}</span>
      <span class="radio-desc">${escapeHtml(zone['detail_' + state.lang])}</span>
      <span class="radio-fee" data-zone-fee="${escapeHtml(zone.id)}">${escapeHtml(feeLabel(zoneFee(zone.id)))}</span>
    </label>`;
  }).join('');

  const methods = paymentMethods();
  if (!methods.some(([id]) => id === state.selectedPayment)) state.selectedPayment = methods[0]?.[0];
  byId('checkout-payment-options').innerHTML = methods.map(([id, method]) => {
    const label = method['name_' + state.lang];
    const brand = mobilePaymentBrands[id];
    const showLabel = !brand?.names.includes(label.trim().toLowerCase());
    return `
      <button type="button" class="payment-method-card" id="pay-${id}-card" data-payment-method="${id}" data-payment-brand="${id}" aria-pressed="false" aria-label="${escapeHtml(label)}">
        ${brand ? `<img src="${brand.logo}" alt="" class="payment-method-logo">` : ''}
        ${showLabel ? `<span class="payment-method-name">${escapeHtml(label)}</span>` : ''}
        ${brand ? `<span class="payment-method-badge">${tx('payment_manual')}</span>` : ''}
      </button>`;
  }).join('');
  if (state.selectedPayment) selectPaymentMethod(state.selectedPayment);

  const mobile = methods.filter(([id]) => id !== 'cod');
  byId('footer-mobile-payments').hidden = !mobile.length;
  byId('footer-payment-methods').replaceChildren(...mobile.map(([id, method]) => {
    const line = document.createElement('div');
    line.className = 'footer-payment-row';
    line.dataset.paymentBrand = id;
    const brand = mobilePaymentBrands[id];
    const label = methodName(id);
    const showLabel = !brand?.names.includes(label.trim().toLowerCase());
    if (brand) {
      const img = document.createElement('img');
      img.src = brand.logo;
      img.alt = showLabel ? '' : label;
      img.className = 'footer-payment-logo';
      line.append(img);
    }
    if (showLabel) {
      const name = document.createElement('span');
      name.textContent = label;
      line.append(name);
    }
    const number = document.createElement('span');
    number.className = 'footer-payment-number';
    number.textContent = method.number;
    line.append(number);
    return line;
  }));
}

function updateStoreDetails() {
  const { contact_phone, contact_whatsapp, contact_email } = state.settings;
  const messages = { general: t('whatsapp_general'), wholesale: t('whatsapp_wholesale') };
  document.querySelectorAll('[data-store-whatsapp]').forEach((link) => {
    const message = messages[link.dataset.storeWhatsapp];
    link.href = `https://wa.me/${contact_whatsapp}${message ? '?text=' + encodeURIComponent(message) : ''}`;
  });
  document.querySelectorAll('.top-whatsapp-number').forEach((element) => {
    element.textContent = contact_whatsapp.replace(/^88(?=01)/, '');
  });
  document.querySelectorAll('[data-store-phone]').forEach((link) => {
    link.href = 'tel:' + contact_phone;
    link.textContent = contact_phone;
  });
  document.querySelectorAll('[data-store-email]').forEach((link) => {
    link.href = 'mailto:' + contact_email;
    link.textContent = contact_email;
  });
  updateBrand();
  renderCheckoutOptions();
  renderAnnouncement();
  updateCartUI();
}

const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
function announcementSlide(slide) {
  const item = document.createElement('div');
  item.className = 'announcement-item';

  const available = slide.link && (!slide.link.startsWith('#') || !byId(slide.link.slice(1))?.hidden);
  const entry = document.createElement(available ? 'a' : 'span');
  entry.className = 'announcement-text';
  if (available) {
    entry.href = slide.link;
    entry.setAttribute('data-announcement-link', '');
  }

  const title = slide['title_' + state.lang];
  if (title) {
    const badge = document.createElement('span');
    badge.className = 'announcement-badge';
    badge.textContent = title;
    entry.append(badge);
  }
  entry.append(slide['text_' + state.lang] || '');
  item.append(entry);

  const separator = document.createElement('span');
  separator.className = 'ticker-sep';
  separator.setAttribute('aria-hidden', 'true');
  separator.textContent = '•';
  return [item, separator];
}

function fitAnnouncementTrack() {
  const viewport = byId('announcement-viewport');
  const track = byId('announcement-track');
  const group = byId('announcement-items');
  const groupWidth = group.getBoundingClientRect().width;
  if (!viewport.clientWidth || !groupWidth || !state.settings.announcement?.slides.length) return;

  const repeats = Math.ceil(viewport.clientWidth / groupWidth);
  if (track.childElementCount !== repeats * 2) {
    Array.from(track.children).slice(1).forEach((duplicate) => duplicate.remove());
    const duplicate = group.cloneNode(true);
    duplicate.removeAttribute('id');
    duplicate.setAttribute('aria-hidden', 'true');
    duplicate.querySelectorAll('a').forEach((link) => { link.tabIndex = -1; });
    const copies = Array.from({ length: repeats * 2 - 1 }, () => duplicate.cloneNode(true));
    track.append(...copies);
  }

  const { interval, slides } = state.settings.announcement;
  track.style.setProperty('--announcement-duration', `${interval * slides.length * repeats}s`);
  track.classList.add('is-looping');
}

function setAnnouncementPaused(paused) {
  byId('top-announcement').dataset.paused = String(paused);
}

function renderAnnouncement() {
  const config = state.settings.announcement;
  if (!config) return;

  const bar = byId('top-announcement');
  const hasSlides = config.slides.length > 0;
  const hasWhatsapp = Boolean(state.settings.contact_whatsapp);
  bar.hidden = !config.enabled || (!hasSlides && !hasWhatsapp);
  byId('announcement-viewport').hidden = !hasSlides;
  byId('announcement-whatsapp').hidden = !hasWhatsapp;

  const track = byId('announcement-track');
  const group = byId('announcement-items');
  track.classList.remove('is-looping');
  group.replaceChildren(...config.slides.flatMap(announcementSlide));
  track.replaceChildren(group);
  setAnnouncementPaused(bar.dataset.paused === 'true');
  fitAnnouncementTrack();
}

function initStorefrontSettings() {
  const masthead = byId('site-masthead');
  const mastheadObserver = new ResizeObserver(([entry]) => {
    document.documentElement.style.setProperty('--masthead-height', `${entry.contentRect.height}px`);
  });
  mastheadObserver.observe(masthead);

  const announcementObserver = new ResizeObserver(fitAnnouncementTrack);
  announcementObserver.observe(byId('announcement-viewport'));
  announcementObserver.observe(byId('announcement-items'));
  setAnnouncementPaused(motionPreference.matches);
  motionPreference.addEventListener('change', ({ matches }) => setAnnouncementPaused(matches));
  byId('delivery-zone-options').addEventListener('change', (event) => {
    if (event.target.name === 'delivery_zone') handleZoneChange(event.target.value);
  });
  byId('checkout-payment-options').addEventListener('click', (event) => {
    const method = event.target.closest('[data-payment-method]');
    if (method) selectPaymentMethod(method.dataset.paymentMethod);
  });
}

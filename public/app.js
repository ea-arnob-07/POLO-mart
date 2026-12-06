/**
 * POLO mart storefront
 * Catalogue, shopping bag, checkout, and order tracking
 */

const state = {
  lang: 'en',
  products: [],
  catalogLoaded: false,
  settingsLoaded: false,
  selectedVariants: {},
  cardQuantities: {},
  searchQuery: '',
  sortBy: 'featured',
  heroId: null,
  cart: [],
  selectedZone: 'coxs_bazar',
  selectedPayment: 'cod',
  currentCategory: 'all',
  settings: {
    contact_phone: '01711237482',
    contact_whatsapp: '8801711237482',
    contact_email: 'shafiulazam7482@gmail.com',
    mobile_payment_number: '01313602221',
  },
};

const HERO_CAROUSEL_INTERVAL_MS = 3000;
const MAX_CART_QUANTITY = 99;
let heroCarouselTimer = null;
let heroShowcaseVisible = false;
let headerScrollFrame = null;


function t(key, params = {}) {
  const text = state.settings.copy?.[state.lang]?.[key] ?? storeCopy[state.lang][key] ?? '';
  return text.replace(/\{([a-z_]+)\}/g, (token, name) => {
    if (name === 'brand') return brandName();
    if (name === 'payment_methods') return paymentMethods().map(([id]) => methodName(id)).join(', ');
    return params[name] ?? token;
  });
}
const tx = (key, params) => escapeHtml(t(key, params));
const isBn = () => state.lang === 'bn';
const byId = (id) => document.getElementById(id);
const productName = (product) => isBn() ? product.name_bn : product.name_en;
const money = (value) => `৳${new Intl.NumberFormat(isBn() ? 'bn-BD' : 'en-BD').format(value)}`;
const badgeKeys = { 'Polo Offer': 'featured_badge', Everyday: 'badge_everyday' };
const cartKey = 'stylife_cart';

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (character) => entities[character]);
}

function defaultVariant(product) {
  return product.variants.find((v) => v.is_default && v.in_stock)
    || product.variants.find((v) => v.in_stock)
    || product.variants[0];
}

function currentVariant(product) {
  return product.variants.find((v) => v.id === state.selectedVariants[product.id]) || defaultVariant(product);
}

function remainingStock(variant) {
  if (!variant?.in_stock) return 0;
  const inBag = state.cart.find((item) => item.variantId === variant.id);
  return Math.max(0, MAX_CART_QUANTITY - (inBag?.quantity || 0));
}

function cartItem(product, variant, quantity) {
  return {
    variantId: variant.id,
    name_bn: product.name_bn,
    name_en: product.name_en,
    size_label: variant.size_label,
    price: variant.price,
    quantity,
    image: product.primary_image,
  };
}

function restoreCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(cartKey) || '[]');
    if (!Array.isArray(saved)) return;
    for (const item of saved) {
      const product = state.products.find((p) => p.variants.some((v) => v.id === item.variantId));
      if (!product || !Number.isSafeInteger(item.quantity) || item.quantity < 1) continue;
      const variant = product.variants.find((v) => v.id === item.variantId);
      const quantity = Math.min(item.quantity, remainingStock(variant));
      if (quantity > 0) state.cart.push(cartItem(product, variant, quantity));
    }
  } catch (error) {
    console.error('Could not restore shopping bag:', error);
  }
}

function saveCart() {
  try {
    localStorage.setItem(cartKey, JSON.stringify(state.cart));
  } catch (error) {
    console.error('Could not save shopping bag:', error);
  }
  updateCartUI();
  refreshSetCards();
  state.products.forEach(refreshProductCard);
}

document.addEventListener('DOMContentLoaded', () => {
  document.documentElement.lang = state.lang;
  applyLanguageCopy();
  byId('lang-toggle-btn').addEventListener('click', () => {
    state.lang = isBn() ? 'en' : 'bn';
    byId('lang-current-label').textContent = isBn() ? 'EN' : 'বাং';
    document.documentElement.lang = state.lang;
    applyLanguage();
  });
  window.addEventListener('scroll', () => {
    if (headerScrollFrame !== null) return;
    headerScrollFrame = window.requestAnimationFrame(() => {
      byId('site-header').classList.toggle('scrolled', window.scrollY > 20);
      headerScrollFrame = null;
    });
  }, { passive: true });
  initEventListeners();
  initStorefrontSettings();
  fetchSettings();
  fetchProducts();
});

function applyLanguage() {
  applyLanguageCopy();
  renderCategories();
  renderProducts();
  renderHero();
  refreshSetCards();
  updateStoreDetails();
}

function applyLanguageCopy() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-label]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nLabel));
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
}

async function fetchSettings() {
  try {
    const response = await fetch('/api/settings');
    if (!response.ok) return;
    Object.assign(state.settings, await response.json());
    state.settingsLoaded = true;
    applyStoreLayout();
    applyLanguage();
  } catch (error) {
    console.error('Could not load store settings:', error);
  }
}

function selectCategory(category) {
  state.currentCategory = category;
  document.querySelectorAll('.tab-btn').forEach((tab) => {
    const active = tab.dataset.cat === category;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-pressed', active);
  });
  renderProducts();
}

function resetProductSearch() {
  byId('product-search-input').value = '';
  state.searchQuery = '';
}

function initEventListeners() {
  byId('cart-toggle-btn').addEventListener('click', openCartDrawer);
  byId('close-drawer-btn').addEventListener('click', closeCartDrawer);
  byId('drawer-backdrop').addEventListener('click', closeCartDrawer);
  byId('drawer-checkout-btn').addEventListener('click', () => {
    closeCartDrawer();
    openCheckoutModal();
  });

  byId('catalogue-tabs').addEventListener('click', (event) => {
    const tab = event.target.closest('[data-cat]');
    if (tab) selectCategory(tab.dataset.cat);
  });
  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-category]');
    if (!link) return;
    event.preventDefault();
    resetProductSearch();
    selectCategory(link.dataset.category);
    byId('shop').scrollIntoView({ behavior: 'smooth' });
  });
  byId('product-search-input').addEventListener('input', (event) => {
    state.searchQuery = event.target.value.toLowerCase().trim();
    renderProducts();
  });
  byId('product-sort-select').addEventListener('change', (event) => {
    state.sortBy = event.target.value;
    renderProducts();
  });

  byId('hero-quick-add-btn').addEventListener('click', () => openProductModal(state.heroId));
  byId('hero-carousel-prev').addEventListener('click', () => {
    navigateHeroProduct(-1);
    startHeroCarousel();
  });
  byId('hero-carousel-next').addEventListener('click', () => {
    navigateHeroProduct(1);
    startHeroCarousel();
  });
  initHeroCarousel();
  document.querySelectorAll('[data-open-set]').forEach((button) => {
    button.addEventListener('click', () => openSetModal(button.closest('[data-set-key]')));
  });

  byId('checkout-form').addEventListener('submit', handleCheckoutSubmit);
  byId('order-track-form').addEventListener('submit', handleTrackingSubmit);
  initSecretAdminTrigger();
}

// Secret Admin Triple Click Trigger Handler
function initSecretAdminTrigger() {
  const triggerEl = document.getElementById('admin-secret-trigger');
  const footerWrap = document.getElementById('footer-copyright-trigger');
  let clickCount = 0;
  let clickTimer = null;

  function triggerAdminRedirect() {
    clickCount = 0;
    clearTimeout(clickTimer);
    showToast('🔒 অ্যাডমিন পোর্টাল ওপেন হচ্ছে...');
    setTimeout(() => {
      window.location.href = '/admin';
    }, 280);
  }

  function handleAdminClick(e) {
    clickCount++;
    clearTimeout(clickTimer);

    if (clickCount >= 3) {
      triggerAdminRedirect();
      return;
    }

    // Reset count if user doesn't complete 3 clicks within 1.5 seconds
    clickTimer = setTimeout(() => {
      clickCount = 0;
    }, 1500);
  }

  if (triggerEl) {
    triggerEl.addEventListener('click', (e) => {
      e.stopPropagation();
      handleAdminClick(e);
    });
  }

  if (footerWrap) {
    footerWrap.addEventListener('click', (e) => {
      handleAdminClick(e);
    });
    footerWrap.querySelector('.footer-admin-link')?.addEventListener('click', (e) => {
      e.stopPropagation();
    });
  }

  // Keyboard shortcut: Ctrl+Shift+A or Cmd+Shift+A
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'A' || e.key === 'a')) {
      e.preventDefault();
      triggerAdminRedirect();
    }
  });
}

async function fetchProducts() {
  try {
    const response = await fetch('/api/products');
    if (!response.ok) throw new Error('Catalogue unavailable');
    state.products = (await response.json()).filter((product) => product.variants.length > 0);
    state.cart = [];
    restoreCart();
    state.catalogLoaded = true;
    renderProducts();
    renderHero();
    saveCart();
  } catch (error) {
    console.error('Could not load products:', error);
    byId('products-grid').textContent = t('catalog_error');
  }
}

function productBadge(product) {
  const key = Object.hasOwn(badgeKeys, product.badge) ? badgeKeys[product.badge] : null;
  return key ? t(key) : product.badge || '';
}

function renderHero() {
  const product = state.products.find((p) => p.id === state.heroId)
    || state.products.find((p) => p.slug === 'classic-navy-polo') || state.products[0];
  byId('hero-showcase').hidden = !product;
  if (!product) {
    state.heroId = null;
    startHeroCarousel();
    return;
  }

  state.heroId = product.id;
  switchHeroProduct(product.id);
  byId('hero-carousel-prev').setAttribute('aria-label', t('hero_previous'));
  byId('hero-carousel-next').setAttribute('aria-label', t('hero_next'));
  const controlsDisabled = state.products.length < 2;
  byId('hero-carousel-prev').disabled = controlsDisabled;
  byId('hero-carousel-next').disabled = controlsDisabled;
  startHeroCarousel();
}

function switchHeroProduct(productId) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  state.heroId = productId;

  const img = byId('hero-featured-img');
  img.src = product.primary_image;
  img.alt = productName(product);
  byId('hero-caption-name').textContent = productName(product);
  byId('hero-caption-sub').textContent = isBn() ? product.short_desc_bn : product.short_desc_en;
  byId('hero-quick-price').textContent = money(currentVariant(product).price);
  byId('hero-quick-add-btn').disabled = product.variants.every((variant) => !variant.in_stock);

  const badge = byId('hero-stage-badge');
  badge.textContent = productBadge(product);
  badge.hidden = !badge.textContent;
}

function navigateHeroProduct(direction) {
  if (state.products.length < 2) return;
  const currentIndex = state.products.findIndex((product) => product.id === state.heroId);
  const nextIndex = (currentIndex + direction + state.products.length) % state.products.length;
  switchHeroProduct(state.products[nextIndex].id);
}

function startHeroCarousel() {
  if (heroCarouselTimer !== null) window.clearInterval(heroCarouselTimer);
  heroCarouselTimer = null;

  const showcase = byId('hero-showcase');
  const interactionActive = showcase.hidden || showcase.matches(':hover') || showcase.contains(document.activeElement);
  if (state.products.length < 2 || document.hidden || !heroShowcaseVisible || interactionActive || motionPreference.matches || byId('home').hidden) return;

  heroCarouselTimer = window.setInterval(() => navigateHeroProduct(1), HERO_CAROUSEL_INTERVAL_MS);
}

function initHeroCarousel() {
  const showcase = byId('hero-showcase');
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    heroShowcaseVisible = entry.isIntersecting;
    startHeroCarousel();
  });
  visibilityObserver.observe(showcase);
  showcase.addEventListener('pointerenter', startHeroCarousel);
  showcase.addEventListener('pointerleave', startHeroCarousel);
  showcase.addEventListener('focusin', startHeroCarousel);
  showcase.addEventListener('focusout', () => {
    window.setTimeout(startHeroCarousel, 0);
  });
  document.addEventListener('visibilitychange', startHeroCarousel);

  const imageWrap = byId('hero-stage-img-wrap');
  let swipeStart = null;
  imageWrap.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    swipeStart = { x: event.clientX, y: event.clientY };
  });
  imageWrap.addEventListener('pointerup', (event) => {
    if (!swipeStart) return;
    const deltaX = event.clientX - swipeStart.x;
    const deltaY = event.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.abs(deltaX) < 45 || Math.abs(deltaX) <= Math.abs(deltaY)) return;
    navigateHeroProduct(deltaX < 0 ? 1 : -1);
    startHeroCarousel();
  });
  imageWrap.addEventListener('pointercancel', () => {
    swipeStart = null;
  });
}

function priceMarkup(variant, priceClass = 'price-currency') {
  return `<div class="price-line">
    <span class="${priceClass}" data-sale-price>${money(variant.price)}</span>
    <s class="offer-regular-price" data-regular-price${variant.regular_price > variant.price ? '' : ' hidden'}>${money(variant.regular_price)}</s>
  </div>`;
}

function variantButtons(product, callback) {
  const active = currentVariant(product);
  return product.variants.map((variant) => `
    <button type="button" data-variant="${variant.id}" class="variant-chip${variant.id === active.id ? ' active' : ''}${variant.in_stock ? '' : ' variant-sold-out'}"
      aria-pressed="${variant.id === active.id}" onclick="${callback}(${product.id}, ${variant.id})">
      ${escapeHtml(variant.size_label)}
    </button>`).join('');
}

function renderProducts() {
  if (!state.catalogLoaded) return;
  const grid = byId('products-grid');
  const { currentCategory, searchQuery, sortBy } = state;
  const products = state.products.filter((p) => {
    if (currentCategory !== 'all' && p.category !== currentCategory) return false;
    return [p.name_bn, p.name_en, p.short_desc_bn, p.short_desc_en, p.slug,
      categoryName(p.category, 'bn'), categoryName(p.category, 'en')]
      .some((value) => value?.toLowerCase().includes(searchQuery));
  });

  if (sortBy === 'price-asc') products.sort((a, b) => currentVariant(a).price - currentVariant(b).price);
  if (sortBy === 'price-desc') products.sort((a, b) => currentVariant(b).price - currentVariant(a).price);
  if (sortBy === 'name') products.sort((a, b) => productName(a).localeCompare(productName(b), state.lang));

  if (products.length === 0) {
    grid.innerHTML = `
      <div class="no-products">
        <p>${tx('catalog_empty')}</p>
        <button type="button" class="btn-secondary" id="reset-product-search">${tx('tab_all')}</button>
      </div>`;
    byId('reset-product-search').addEventListener('click', () => {
      resetProductSearch();
      selectCategory('all');
    });
    return;
  }

  grid.innerHTML = products.map((product) => {
    const { id, slug } = product;
    const name = escapeHtml(productName(product));
    const desc = escapeHtml(isBn() ? product.short_desc_bn : product.short_desc_en);
    const badge = productBadge(product);
    return `
      <article class="product-card" id="product-card-${escapeHtml(slug)}">
        ${badge ? `<span class="product-card-badge">${escapeHtml(badge)}</span>` : ''}
        <div class="product-img-container" onclick="openProductModal(${id})">
          <img src="${escapeHtml(product.primary_image)}" alt="${name}" class="product-thumbnail" loading="lazy" width="414" height="414">
          <button type="button" class="product-quick-view-btn" onclick="event.stopPropagation(); openProductModal(${id})">${tx('quick_view')}</button>
        </div>
        <span class="product-category-label">${escapeHtml(categoryName(product.category))}</span>
        <h3 class="product-title" onclick="openProductModal(${id})">${name}</h3>
        <p class="product-short-desc">${desc}</p>
        <div class="variant-selector">${variantButtons(product, 'handleVariantSelect')}</div>
        <div class="product-card-controls">
          <div class="card-qty-row">
            <div class="product-price-box">
              ${priceMarkup(currentVariant(product))}
              <span class="stock-tag" data-stock-label></span>
            </div>
            <div class="qty-stepper">
              <button type="button" class="qty-btn" data-quantity-down onclick="changeCardQty(${id}, -1)" aria-label="${tx('quantity_less')}">−</button>
              <span class="qty-num" data-card-quantity>1</span>
              <button type="button" class="qty-btn" data-quantity-up onclick="changeCardQty(${id}, 1)" aria-label="${tx('quantity_more')}">+</button>
            </div>
          </div>
          <div class="card-action-btns-row">
            <button type="button" class="btn-card-add" data-stock-action onclick="handleCardAddCart(${id})">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
              <span>${tx('add_btn')}</span>
            </button>
            <button type="button" class="btn-card-buynow" data-stock-action onclick="handleCardBuyNow(${id})">
              <span>⚡ ${tx('buy_now')}</span>
            </button>
          </div>
        </div>
      </article>`;
  }).join('');
  products.forEach(refreshProductCard);
}

function refreshVariantControls(element, variant) {
  element.querySelector('[data-sale-price]').textContent = money(variant.price);
  const regular = element.querySelector('[data-regular-price]');
  regular.textContent = money(variant.regular_price);
  regular.hidden = !(variant.regular_price > variant.price);

  const stockLabel = element.querySelector('[data-stock-label]');
  stockLabel.textContent = t(variant.in_stock ? 'in_stock' : 'out_of_stock');
  stockLabel.classList.toggle('stock-unavailable', !variant.in_stock);
  element.querySelectorAll('[data-stock-action]').forEach((button) => {
    button.disabled = remainingStock(variant) === 0;
  });
  element.querySelectorAll('[data-variant]').forEach((button) => {
    const active = Number(button.dataset.variant) === variant.id;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
  });
}

function refreshProductCard(product) {
  const card = byId(`product-card-${product.slug}`);
  if (!card) return;
  const variant = currentVariant(product);
  const available = remainingStock(variant);
  const quantity = Math.max(1, Math.min(state.cardQuantities[product.id] || 1, available, MAX_CART_QUANTITY));
  state.cardQuantities[product.id] = quantity;
  refreshVariantControls(card, variant);
  card.querySelector('[data-card-quantity]').textContent = quantity;
  card.querySelector('[data-quantity-down]').disabled = quantity <= 1;
  card.querySelector('[data-quantity-up]').disabled = quantity >= Math.min(available, MAX_CART_QUANTITY);
}

window.changeCardQty = function(productId, delta) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  state.cardQuantities[productId] = (state.cardQuantities[productId] || 1) + delta;
  refreshProductCard(product);
};

window.handleVariantSelect = function(productId, variantId) {
  const product = state.products.find((p) => p.id === productId);
  if (!product?.variants.some((variant) => variant.id === variantId)) return;
  state.selectedVariants[productId] = variantId;
  refreshProductCard(product);
  refreshSetCards();
  if (state.heroId === productId) byId('hero-quick-price').textContent = money(currentVariant(product).price);
};

window.handleCardAddCart = function(productId) {
  addProductToCart(productId, state.cardQuantities[productId] || 1);
};

window.handleCardBuyNow = function(productId) {
  if (addProductToCart(productId, state.cardQuantities[productId] || 1, false)) openCheckoutModal();
};

function setProducts(card) {
  return (state.settings.sets?.[card.dataset.setKey] || []).map((id) => state.products.find((product) => product.id === id));
}

function renderSetDetails(card, products) {
  const list = card.querySelector('[data-set-list]');
  const isBundle = list.tagName === 'UL';
  list.replaceChildren(...products.map((product) => {
    const item = document.createElement(isBundle ? 'li' : 'span');
    if (!isBundle) item.className = 'look-pill';
    item.textContent = productName(product);
    return item;
  }));

  const media = state.settings.media?.[card.dataset.setKey];
  const wrap = card.querySelector('.bundle-img-wrap, .look-img-wrap');
  let image = wrap.querySelector('img:not([data-set-photos] img)');
  if (!image) {
    image = document.createElement('img');
    image.loading = 'lazy';
    image.alt = '';
    image.className = isBundle ? 'bundle-img' : 'look-img';
    wrap.prepend(image);
  }
  let photos = wrap.querySelector('[data-set-photos]');
  if (!photos) {
    photos = document.createElement('div');
    photos.className = 'set-product-photos';
    photos.dataset.setPhotos = '';
    photos.setAttribute('aria-hidden', 'true');
    wrap.insertBefore(photos, image.nextSibling);
  }
  image.hidden = !media;
  photos.hidden = Boolean(media);
  if (media && image.getAttribute('src') !== media) image.src = media;
  if (!media) {
    const sources = products.slice(0, 4).map((product) => product.primary_image);
    if (photos.dataset.sources === JSON.stringify(sources)) return;
    photos.dataset.sources = JSON.stringify(sources);
    photos.dataset.count = sources.length;
    photos.replaceChildren(...sources.map((src) => {
      const photo = document.createElement('img');
      photo.src = src;
      photo.alt = '';
      photo.loading = 'lazy';
      return photo;
    }));
  }
}

function setPrices(variants) {
  return variants.reduce((amounts, variant) => ({
    total: amounts.total + variant.price,
    regular: amounts.regular + Math.max(variant.price, variant.regular_price || 0),
  }), { total: 0, regular: 0 });
}

function refreshSetCards() {
  document.querySelectorAll('[data-set-key]').forEach((card) => {
    const products = setProducts(card);
    card.hidden = !products.length || products.some((product) => !product);
    if (card.hidden) return;
    renderSetDetails(card, products);
    const variants = products.map((product) => {
      const preferred = currentVariant(product);
      return remainingStock(preferred) ? preferred : product.variants.find((variant) => remainingStock(variant) > 0) || preferred;
    });
    card.querySelector('[data-open-set]').disabled = variants.some((variant) => remainingStock(variant) === 0);
    const price = card.querySelector('[data-set-total]');
    if (!price) return;
    const { total, regular } = setPrices(variants);
    const regularElement = card.querySelector('[data-set-regular]');
    const discount = card.querySelector('[data-set-discount]');
    price.textContent = money(total);
    regularElement.textContent = money(regular);
    regularElement.hidden = regular <= total;
    discount.textContent = t('discount_value', { amount: money(regular - total) });
    discount.hidden = regular <= total;
  });
}

function openSetModal(card) {
  const products = setProducts(card);
  if (!products.length || products.some((product) => !product)) return;

  byId('modal-product-title').textContent = card.querySelector('.set-title').textContent;
  const body = byId('modal-product-body');
  body.innerHTML = `
    <form class="set-form">
      <p>${tx('try_sizes')}</p>
      ${products.map((product) => `
        <label class="set-form-row">
          <span>${escapeHtml(productName(product))}</span>
          <select class="form-input" name="size-${product.id}" required>
            ${product.variants.map((variant) => `
              <option value="${variant.id}"${remainingStock(variant) ? '' : ' disabled'}>${escapeHtml(variant.size_label)}${remainingStock(variant) ? '' : ` · ${tx('out_of_stock')}`}</option>`
            ).join('')}
          </select>
        </label>`).join('')}
      <div class="set-form-summary">
        <div class="price-line">
          <strong class="price-currency" data-set-form-total></strong>
          <s class="offer-regular-price" data-set-form-regular></s>
        </div>
        <button type="submit" class="btn-primary">${tx('set_add_action')}</button>
      </div>
    </form>`;

  const form = body.querySelector('form');
  function selectedItems() {
    return products.map((product) => ({
      product,
      variant: product.variants.find((variant) => variant.id === Number(form.elements[`size-${product.id}`].value)),
      quantity: 1,
    }));
  }

  for (const product of products) {
    const preferred = currentVariant(product);
    if (remainingStock(preferred)) form.elements[`size-${product.id}`].value = preferred.id;
  }
  function refreshPrice() {
    const items = selectedItems();
    const valid = items.every(({ variant }) => variant && remainingStock(variant) > 0);
    form.querySelector('[type=submit]').disabled = !valid;
    if (!valid) return;
    const { total, regular } = setPrices(items.map(({ variant }) => variant));
    form.querySelector('[data-set-form-total]').textContent = money(total);
    const regularElement = form.querySelector('[data-set-form-regular]');
    regularElement.textContent = money(regular);
    regularElement.hidden = regular <= total;
  }

  form.addEventListener('change', refreshPrice);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const message = t('set_added');
    if (addItemsToCart(selectedItems(), message)) closeProductModal();
  });
  refreshPrice();
  byId('product-detail-modal').classList.add('active');
}

function addProductToCart(productId, quantity, revealBag = true) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return false;
  const variant = currentVariant(product);
  const label = `${productName(product)} (${variant.size_label})`;
  const message = t('product_added', { item: label });
  return addItemsToCart([{ product, variant, quantity }], message, revealBag);
}

function addItemsToCart(items, message, revealBag = true) {
  if (items.some(({ variant, quantity }) => !variant || remainingStock(variant) < quantity)) {
    showToast(t('stock_shortage'), true);
    return false;
  }

  for (const { product, variant, quantity } of items) {
    const item = state.cart.find((entry) => entry.variantId === variant.id);
    if (item) item.quantity += quantity;
    else state.cart.push(cartItem(product, variant, quantity));
  }
  saveCart();
  showToast(message);
  if (revealBag) openCartDrawer();
  return true;
}

window.changeCartQty = function(variantId, delta) {
  const item = state.cart.find((entry) => entry.variantId === variantId);
  const variant = state.products.flatMap((product) => product.variants).find((v) => v.id === variantId);
  if (!item || !variant || (delta > 0 && remainingStock(variant) < delta)) return;

  item.quantity += delta;
  if (item.quantity <= 0) {
    removeFromCart(variantId);
  } else {
    saveCart();
  }
};

window.removeFromCart = function(variantId) {
  state.cart = state.cart.filter((item) => item.variantId !== variantId);
  saveCart();
};

function cartSubtotal() {
  return state.cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
}

function updateCartUI() {
  const totalCount = state.cart.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = cartSubtotal();
  const fee = zoneFee();
  byId('header-cart-count').textContent = totalCount;
  const container = byId('cart-items-container');

  if (state.cart.length === 0) {
    container.innerHTML = `
      <div class="cart-empty-state">
        <div class="empty-icon" aria-hidden="true">🛒</div>
        <p>${tx('cart_empty')}</p>
        <button type="button" class="btn-primary" style="margin-top: 18px;" onclick="closeCartDrawer()">
          ${tx('start_shopping')}
        </button>
      </div>`;
  } else {
    const variants = state.products.flatMap((product) => product.variants);
    container.innerHTML = state.cart.map((item) => {
      const title = escapeHtml(productName(item));
      const variant = variants.find((v) => v.id === item.variantId);
      return `
        <div class="cart-item-row" id="cart-item-${item.variantId}">
          <div class="cart-item-thumb"><img src="${escapeHtml(item.image)}" alt="${title}"></div>
          <div class="cart-item-info">
            <h4>${title}</h4>
            <span class="cart-item-size">${escapeHtml(item.size_label)}</span>
            <div class="cart-item-price">${money(item.price)} × ${item.quantity} = <strong>${money(item.price * item.quantity)}</strong></div>
            <button type="button" class="remove-item-btn" onclick="removeFromCart(${item.variantId})">
              ${tx('remove_item')}
            </button>
          </div>
          <div class="cart-item-qty">
            <button type="button" class="qty-btn" aria-label="−" onclick="changeCartQty(${item.variantId}, -1)">−</button>
            <span class="qty-val">${item.quantity}</span>
            <button type="button" class="qty-btn" aria-label="+" onclick="changeCartQty(${item.variantId}, 1)"${variant && remainingStock(variant) ? '' : ' disabled'}>+</button>
          </div>
        </div>`;
    }).join('');
  }

  byId('cart-drawer-footer').style.display = totalCount ? 'block' : 'none';
  byId('cart-drawer-subtotal').textContent = money(subtotal);
  byId('cart-drawer-delivery-est').textContent = feeLabel(fee);
  byId('cart-drawer-total').textContent = money(subtotal + fee);
  byId('mobile-cart-summary').textContent = `${t('cart_count', { count: new Intl.NumberFormat(state.lang).format(totalCount) })} • ${money(subtotal)}`;
  byId('checkout-subtotal').textContent = money(subtotal);
  byId('checkout-delivery-fee').textContent = feeLabel(fee);
  byId('checkout-grand-total').textContent = money(subtotal + fee);
}

function openCartDrawer() {
  byId('drawer-backdrop').classList.add('active');
  byId('cart-drawer').classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeCartDrawer() {
  byId('drawer-backdrop').classList.remove('active');
  byId('cart-drawer').classList.remove('active');
  document.body.style.overflow = '';
}

window.openProductModal = function(productId) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  const name = productName(product);
  const variant = currentVariant(product);
  const description = (isBn() ? product.full_desc_bn : product.full_desc_en) || (isBn() ? product.short_desc_bn : product.short_desc_en);
  const photos = [...new Set([product.primary_image, product.lifestyle_image, ...product.gallery_images].filter(Boolean))];
  byId('modal-product-title').textContent = name;
  const body = byId('modal-product-body');
  body.innerHTML = `
    <div class="product-detail-grid">
      <div>
        <div class="product-detail-image">
          <img data-product-main src="${escapeHtml(photos[0])}" alt="${escapeHtml(name)}">
        </div>
        ${photos.length > 1 ? `<div class="product-photo-options" aria-label="${tx('product_gallery_label')}">
          ${photos.map((src, index) => `<button type="button" data-photo="${index}" aria-pressed="${index === 0}"
            aria-label="${tx('photo_label', { count: index + 1 })}"><img src="${escapeHtml(src)}" alt=""></button>`).join('')}
        </div>` : ''}
      </div>
      <div>
        <span class="product-category-label">${escapeHtml(categoryName(product.category))}</span>
        <h2 class="product-detail-name">${escapeHtml(name)}</h2>
        <p class="product-detail-description">${escapeHtml(description)}</p>
        <p class="form-label">${tx('choose_size')}</p>
        <div class="variant-selector">${variantButtons(product, 'handleModalVariantChange')}</div>
        <div class="product-detail-footer">
          <div>
            ${priceMarkup(variant)}
            <div class="stock-tag" data-stock-label></div>
          </div>
          <button type="button" class="btn-primary" data-stock-action onclick="handleModalAddCart(${product.id})">${tx('add_btn')}</button>
        </div>
      </div>
    </div>`;
  body.querySelectorAll('[data-photo]').forEach((button, index, buttons) => {
    button.addEventListener('click', () => {
      body.querySelector('[data-product-main]').src = photos[index];
      buttons.forEach((candidate) => candidate.setAttribute('aria-pressed', candidate === button));
    });
  });
  refreshVariantControls(body, variant);
  byId('product-detail-modal').classList.add('active');
};

window.closeProductModal = function() {
  byId('product-detail-modal').classList.remove('active');
};

window.handleModalVariantChange = function(productId, variantId) {
  handleVariantSelect(productId, variantId);
  const product = state.products.find((p) => p.id === productId);
  if (product) refreshVariantControls(byId('modal-product-body'), currentVariant(product));
};

window.handleModalAddCart = function(productId) {
  if (addProductToCart(productId, 1)) closeProductModal();
};

function openCheckoutModal() {
  if (!state.settingsLoaded) {
    showToast(t('settings_loading'), true);
    fetchSettings();
    return;
  }
  if (state.cart.length === 0) {
    showToast(t('cart_empty'), true);
    return;
  }
  updateCartUI();
  byId('checkout-modal').classList.add('active');
}

window.closeCheckoutModal = function() {
  byId('checkout-modal').classList.remove('active');
};

window.handleZoneChange = function(zone) {
  if (!deliveryZones().some(({ id }) => id === zone)) return;
  state.selectedZone = zone;
  document.querySelectorAll('[name="delivery_zone"]').forEach((input) => {
    input.checked = input.value === zone;
    input.closest('.radio-card-label').classList.toggle('selected', input.checked);
  });
  updateCartUI();
};

function paymentInstructions(method, number, order) {
  return t(order ? 'payment_success_instruction' : 'payment_order_instruction', { payment: methodName(method, order), number });
}

window.selectPaymentMethod = function(method) {
  if (!paymentMethods().some(([id]) => id === method)) return;
  state.selectedPayment = method;
  document.querySelectorAll('[data-payment-method]').forEach((button) => {
    const selected = button.dataset.paymentMethod === method;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', selected);
  });
  byId('payment-instruction-box').textContent = method === 'cod'
    ? t('payment_cod_instruction')
    : paymentInstructions(method, state.settings.payments[method].number);
};

async function handleCheckoutSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = byId('confirm-order-submit-btn');
  const label = submit.querySelector('[data-i18n]');
  submit.disabled = true;
  label.textContent = t('placing_order');

  const order = {
    customer_name: byId('checkout-name').value,
    customer_phone: byId('checkout-phone').value,
    delivery_address: byId('checkout-address').value,
    delivery_zone: state.selectedZone,
    payment_method: state.selectedPayment,
    order_notes: byId('checkout-notes').value,
    lang: state.lang,
    expected_total: cartSubtotal() + zoneFee(),
    items: state.cart.map((item) => ({ variant_id: item.variantId, quantity: item.quantity })),
  };

  try {
    const response = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(order),
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 409 || ['error_zone', 'error_stock', 'error_unavailable', 'error_payment'].includes(data.error_key)) {
        await Promise.all([fetchSettings(), fetchProducts()]);
      }
      throw new Error(t(data.error_key, data.params) || data.error || t('error_checkout'));
    }

    byId('success-order-code').textContent = data.order_code;
    byId('success-order-total').textContent = money(data.total_amount);
    byId('success-payment-method').textContent = methodName(data.payment_method, data);
    byId('success-delivery-addr').textContent = `${order.delivery_address} (${data['zone_name_' + state.lang]})`;
    byId('success-whatsapp-btn').href = data.whatsapp_url;

    const payment = byId('success-payment-instructions');
    payment.hidden = !data.payment_number;
    payment.textContent = data.payment_number ? paymentInstructions(data.payment_method, data.payment_number, data) : '';

    closeCheckoutModal();
    form.reset();
    state.cart = [];
    saveCart();
    state.selectedZone = deliveryZones()[0]?.id;
    state.selectedPayment = paymentMethods()[0]?.[0];
    renderCheckoutOptions();
    byId('order-success-modal').classList.add('active');
    fetchProducts();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    submit.disabled = false;
    label.textContent = t('confirm_order_btn');
  }
}

window.closeSuccessModal = function() {
  byId('order-success-modal').classList.remove('active');
};

async function handleTrackingSubmit(event) {
  event.preventDefault();
  const resultBox = byId('track-result-box');
  const button = byId('track-submit-btn');
  button.disabled = true;
  button.textContent = t('tracking_order');

  try {
    const response = await fetch('/api/orders/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_code: byId('track-code-input').value,
        phone: byId('track-phone-input').value,
        lang: state.lang,
      }),
    });
    const order = await response.json();
    if (!response.ok) throw new Error(t(order.error_key) || order.error || t('tracking_error'));

    resultBox.innerHTML = `
      <div class="tracking-result">
        <div class="tracking-result-header">
          <div>
            <small>${tx('order_code_label')}</small>
            <strong>${escapeHtml(order.order_code)}</strong>
          </div>
          <span class="tracking-status">${tx('status_' + order.order_status) || escapeHtml(order.order_status)}</span>
        </div>
        <p><strong>${tx('customer_label')}</strong> · ${escapeHtml(order.customer_name)}</p>
        <p><strong>${tx('form_address')}</strong> · ${escapeHtml(order.delivery_address)}</p>
        <p><strong>${tx('cart_est_total')}</strong> · ${money(order.total_amount)} (${escapeHtml(methodName(order.payment_method, order))}, ${tx('status_' + order.payment_status) || escapeHtml(order.payment_status.replaceAll('_', ' '))})</p>
        <h4>${tx('order_items_label')}</h4>
        <ul class="tracking-items">
          ${order.items.map((item) => `
            <li>
              <span>${escapeHtml(isBn() ? item.product_name_bn : item.product_name_en)} (${escapeHtml(item.size_label)}) × ${item.quantity}</span>
              <strong>${money(item.total_price)}</strong>
            </li>`).join('')}
        </ul>
        <h4>${tx('order_history_label')}</h4>
        <div class="status-timeline">
          ${order.history.map((entry) => `
            <div class="timeline-step active">
              <div class="timeline-status-name">${tx('status_' + entry.new_status) || escapeHtml(entry.new_status)}</div>
              <div class="timeline-time">${escapeHtml(entry.created_at)} · ${escapeHtml(entry.comment)}</div>
            </div>`).join('')}
        </div>
      </div>`;
  } catch (error) {
    resultBox.innerHTML = `<p class="tracking-error">${escapeHtml(error.message)}</p>`;
  } finally {
    resultBox.style.display = 'block';
    button.disabled = false;
    button.textContent = t('track_btn');
  }
}

window.openPolicyModal = function(type) {
  const policy = t(`policy_${type}_body`).split('\n').filter(Boolean);
  if (type === 'shipping') {
    for (const zone of deliveryZones()) policy.push(`${zone['name_' + state.lang]} · ${feeLabel(zoneFee(zone.id))}`);
  }

  byId('policy-modal-title').textContent = t(`policy_${type}`);
  const content = byId('policy-modal-content');
  content.replaceChildren(...policy.map((line) => {
    const p = document.createElement('p');
    p.textContent = line;
    return p;
  }));
  byId('policy-modal').classList.add('active');
};

window.closePolicyModal = function() {
  byId('policy-modal').classList.remove('active');
};

// Toast Notifications
function showToast(message, isError = false) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${isError ? 'error' : ''}`;
  toast.innerHTML = `
    <span>${isError ? '⚠️' : '✓'}</span>
    <span>${escapeHtml(message)}</span>
  `;

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(16px)';
    setTimeout(() => toast.remove(), 300);
  }, 3200);
}

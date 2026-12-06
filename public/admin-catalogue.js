const catalogueEditor = { panel: 'products', products: [], categories: [], selectedProduct: null, search: '' };

async function initCatalogueEditor() {
  const root = byId('catalogue-editor');
  root.textContent = 'পণ্য ও ক্যাটাগরি লোড হচ্ছে…';
  try {
    await loadCatalogueEditorData();
    byId('catalogue-editor-nav').onclick = (event) => {
      const button = event.target.closest('[data-catalogue-panel]');
      if (!button) return;
      const panel = button.dataset.cataloguePanel;
      if (catalogueEditor.panel === panel) return;
      catalogueEditor.panel = panel;
      renderCataloguePanel();
    };
    renderCataloguePanel();
  } catch (error) {
    root.textContent = error.message;
  }
}

async function loadCatalogueEditorData() {
  const [products, categories, settings] = await Promise.all([
    adminApi('/api/admin/products'),
    adminApi('/api/admin/categories'),
    adminApi('/api/settings'),
  ]);
  Object.assign(catalogueEditor, { products, categories, settings });
}

function renderCataloguePanel() {
  const root = byId('catalogue-editor');
  const panel = catalogueEditor.panel;
  byId('catalogue-editor-nav').querySelectorAll('button').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.cataloguePanel === panel);
  });

  if (panel === 'products') renderProductWorkspace(root);
  if (panel === 'categories') renderCategoryWorkspace(root);
  if (panel === 'sets') renderSetWorkspace(root);
}

function renderProductWorkspace(root) {
  root.innerHTML = `<div class="editor-workspace">
    <aside class="editor-card editor-sidebar">
      <div class="editor-heading"><h2>পণ্যসমূহ</h2><button type="button" class="btn-primary" id="new-product-btn">নতুন পণ্য</button></div>
      ${textField('পণ্য খুঁজুন', 'catalogue_search', catalogueEditor.search, { type: 'search', placeholder: 'নাম, ক্যাটাগরি বা SKU' })}
      <div id="admin-product-list" class="editor-list"></div>
    </aside>
    <div id="product-editor"></div>
  </div>`;
  root.querySelector('[name=catalogue_search]').addEventListener('input', (event) => {
    catalogueEditor.search = event.target.value;
    renderProductList();
  });
  byId('new-product-btn').addEventListener('click', () => chooseProduct('new'));
  byId('admin-product-list').addEventListener('click', (event) => {
    const row = event.target.closest('[data-editor-product]');
    if (row) chooseProduct(Number(row.dataset.editorProduct));
  });
  renderProductList();
  renderProductForm();
}

function renderProductList() {
  const list = byId('admin-product-list');
  const query = catalogueEditor.search.trim().toLowerCase();
  const products = catalogueEditor.products.filter((product) => {
    const category = catalogueEditor.categories.find(({ slug }) => slug === product.category);
    return [product.name_bn, product.name_en, product.slug, category?.name_bn, category?.name_en,
      ...product.variants.map(({ sku }) => sku)].some((value) => value?.toLowerCase().includes(query));
  });

  list.innerHTML = products.map((product) => {
    const category = catalogueEditor.categories.find(({ slug }) => slug === product.category);
    const total = product.variants.reduce((sum, size) => sum + (size.is_active ? size.stock : 0), 0);
    const hidden = !product.is_active || !category?.is_active;
    const label = hidden ? 'লুকানো' : total ? `${total} স্টকে` : 'স্টক শেষ';
    return `<button type="button" class="editor-list-row" data-editor-product="${product.id}" aria-pressed="${product.id === catalogueEditor.selectedProduct}">
      <img src="${escapeHtml(product.primary_image)}" alt="">
      <span><strong>${escapeHtml(product.name_bn)}</strong><small>${escapeHtml(category?.name_bn || product.category)}</small></span>
      <span class="editor-stock${hidden || !total ? ' muted' : ''}">${escapeHtml(label)}</span>
    </button>`;
  }).join('') || '<p class="editor-hint">কোনো পণ্য পাওয়া যায়নি।</p>';
}

function chooseProduct(id) {
  catalogueEditor.selectedProduct = id;
  renderProductList();
  renderProductForm();
  if (window.matchMedia('(max-width: 760px)').matches) byId('product-editor').scrollIntoView({ block: 'start' });
}

function variantEditor(size = {}, isDefault = false) {
  const hasStock = Number.isSafeInteger(size.stock);
  return `<div class="editor-row size-editor-row" data-size-id="${size.id || ''}" data-stock="${size.id && hasStock ? size.stock : ''}">
    <div class="editor-grid size-fields">
      ${textField('সাইজ', 'size_label', size.size_label, { required: true, maxlength: 45, placeholder: 'M / 32 / One size' })}
      ${textField('SKU', 'sku', size.sku, { maxlength: 65, placeholder: 'ফাঁকা রাখলে তৈরি হবে' })}
      ${textField('নিয়মিত মূল্য (৳)', 'regular_price', size.regular_price, { type: 'number', min: 1, max: 1000000 })}
      ${textField('বিক্রয়মূল্য (৳)', 'price', size.price, { type: 'number', required: true, min: 1, max: 1000000 })}
      ${textField('স্টক', 'stock', size.stock ?? 0, { type: 'number', required: true, min: 0, max: 1000000 })}
    </div>
    <div class="editor-row-actions">
      ${checkField('সাইজটি দেখান', 'size_active', size.is_active ?? true)}
      <label class="editor-check"><input type="radio" name="default_variant"${isDefault ? ' checked' : ''}> ডিফল্ট সাইজ</label>
      <button type="button" class="editor-text-button" data-editor-action="move-up" aria-label="সাইজ উপরে নিন">↑</button>
      <button type="button" class="editor-text-button" data-editor-action="move-down" aria-label="সাইজ নিচে নিন">↓</button>
      <button type="button" class="editor-text-button" data-editor-action="remove-size">${size.id ? 'লুকান' : 'সরান'}</button>
    </div>
  </div>`;
}

function galleryEditor(value = '') {
  return `<div class="editor-row gallery-editor-row">
    ${imageField('গ্যালারির ছবি', 'gallery_image', value)}
    <button type="button" class="editor-text-button" data-editor-action="remove-gallery">ছবি সরান</button>
  </div>`;
}

function renderProductForm() {
  const container = byId('product-editor');
  const selected = catalogueEditor.selectedProduct;
  if (!selected) {
    container.innerHTML = '<div class="editor-card editor-empty"><h2>পণ্য বেছে নিন</h2><p>তালিকা থেকে পণ্য খুলুন অথবা নতুন পণ্য যোগ করুন।</p></div>';
    return;
  }
  const product = catalogueEditor.products.find(({ id }) => id === selected) || { variants: [], gallery_images: [] };
  const isNew = !product.id;
  const categories = catalogueEditor.categories.map((category) => [
    category.slug, category.name_bn + (category.is_active ? '' : ' (লুকানো)'),
  ]);
  container.innerHTML = `<form class="editor-card editor-form" id="product-editor-form">
    <div class="editor-heading"><h2>${isNew ? 'নতুন পণ্য' : escapeHtml(product.name_bn)}</h2>
      ${product.id ? `<small class="editor-hint">#${product.id}</small>` : ''}
    </div>
    <div class="editor-grid">
      ${textField('পণ্যের নাম (বাংলা)', 'name_bn', product.name_bn, { required: true })}
      ${textField('পণ্যের নাম (English)', 'name_en', product.name_en, { required: true })}
      ${selectField('ক্যাটাগরি', 'category', product.category, categories)}
      ${textField('পণ্যের URL slug', 'slug', product.slug, { maxlength: 90, placeholder: 'ফাঁকা রাখলে নাম থেকে তৈরি হবে' })}
      ${textField('ব্যাজ / অফারের লেবেল', 'badge', product.badge, { maxlength: 60 })}
      ${textField('তালিকায় অবস্থান', 'sort_order', product.sort_order ?? 0, { type: 'number', min: 0, max: 9999 })}
    </div>
    <div class="editor-row-actions">
      ${checkField('স্টোরে পণ্য দেখান', 'is_active', product.is_active ?? true)}
      ${checkField('ফিচার্ড পণ্য', 'is_featured', product.is_featured ?? false)}
    </div>
    <div class="editor-grid">
      ${textArea('সংক্ষিপ্ত বিবরণ (বাংলা)', 'short_desc_bn', product.short_desc_bn, { maxlength: 400, rows: 2 })}
      ${textArea('সংক্ষিপ্ত বিবরণ (English)', 'short_desc_en', product.short_desc_en, { maxlength: 400, rows: 2 })}
      ${textArea('বিস্তারিত বিবরণ (বাংলা)', 'full_desc_bn', product.full_desc_bn)}
      ${textArea('বিস্তারিত বিবরণ (English)', 'full_desc_en', product.full_desc_en)}
    </div>
    <div class="editor-heading"><h3>পণ্যের ছবি</h3>
      <button type="button" class="btn-secondary" data-editor-action="add-gallery">গ্যালারিতে ছবি যোগ করুন</button></div>
    <div class="editor-grid">
      ${imageField('মূল ছবি', 'primary_image', product.primary_image, true)}
      ${imageField('অতিরিক্ত ছবি', 'lifestyle_image', product.lifestyle_image || '')}
    </div>
    <div data-gallery-list class="editor-rows">${product.gallery_images.map(galleryEditor).join('')}</div>
    <div class="editor-heading"><h3>সাইজ, দাম ও স্টক</h3>
      <div class="editor-row-actions">
        <button type="button" class="btn-secondary" data-editor-action="add-size">সাইজ যোগ করুন</button>
        <button type="button" class="btn-secondary" data-editor-action="zero-stock">সব সাইজের স্টক ০</button>
      </div>
    </div>
    <p class="editor-hint">নিয়মিত দামের চেয়ে বিক্রয়মূল্য কম হলে ছাড় দেখাবে। সাইজবিহীন পণ্যের জন্য One size লিখুন।</p>
    <div data-variant-list class="editor-rows">${product.variants.length
      ? product.variants.map((size) => variantEditor(size, Boolean(size.is_default))).join('')
      : variantEditor({}, true)}</div>
    ${saveActions('পণ্য সেভ করুন')}
  </form>`;

  const form = byId('product-editor-form');
  bindImageFields(form);
  const sizes = form.querySelector('[data-variant-list]');
  const gallery = form.querySelector('[data-gallery-list]');
  form.addEventListener('click', (event) => {
    const button = event.target.closest('[data-editor-action]');
    if (!button) return;
    const row = button.closest('.editor-row');
    switch (button.dataset.editorAction) {
      case 'add-size':
        sizes.insertAdjacentHTML('beforeend', variantEditor());
        sizes.lastElementChild.querySelector('input').focus();
        break;
      case 'zero-stock':
        sizes.querySelectorAll('[name=stock]').forEach((input) => { input.value = 0; });
        break;
      case 'remove-size':
        if (row.dataset.sizeId) {
          row.querySelector('[name=size_active]').checked = false;
          row.querySelector('[name=default_variant]').checked = false;
        } else row.remove();
        break;
      case 'move-up':
        if (row.previousElementSibling) row.previousElementSibling.before(row);
        button.focus();
        break;
      case 'move-down':
        if (row.nextElementSibling) row.nextElementSibling.after(row);
        button.focus();
        break;
      case 'add-gallery':
        if (gallery.childElementCount < 8) gallery.insertAdjacentHTML('beforeend', galleryEditor());
        bindImageFields(gallery);
        gallery.lastElementChild?.querySelector('input')?.focus();
        break;
      case 'remove-gallery':
        row.remove();
        break;
    }
  });

  bindEditorSave(form, async () => {
    const data = new FormData(form);
    const value = Object.fromEntries(data);
    for (const key of ['is_active', 'is_featured']) value[key] = form.elements[key].checked;
    value.gallery_images = data.getAll('gallery_image').filter((url) => url.trim());
    value.variants = Array.from(sizes.children, (row, index) => {
      const field = (name) => row.querySelector(`[name="${name}"]`);
      const id = Number(row.dataset.sizeId);
      const oldStock = Number(row.dataset.stock);
      const stock = Number(field('stock').value);
      return {
        ...(id ? { id } : {}),
        ...(!id || oldStock !== stock ? { stock, ...(id ? { expected_stock: oldStock } : {}) } : {}),
        size_label: field('size_label').value,
        sku: field('sku').value,
        price: field('price').value,
        regular_price: field('regular_price').value,
        is_active: field('size_active').checked,
        is_default: field('default_variant').checked && field('size_active').checked,
        sort_order: index,
      };
    });
    const result = await adminApi('/api/admin/products' + (isNew ? '' : '/' + product.id), {
      method: isNew ? 'POST' : 'PATCH', body: value,
    });
    await loadCatalogueEditorData();
    catalogueEditor.selectedProduct = result.id;
    renderProductList();
    renderProductForm();
    showEditorMessage(byId('product-editor-form'), 'পণ্য সেভ হয়েছে।');
  });
}

function renderCategoryWorkspace(root, selected = '') {
  const current = catalogueEditor.categories.find(({ slug }) => slug === selected) || {};
  root.innerHTML = `<div class="editor-workspace">
    <aside class="editor-card editor-sidebar">
      <div class="editor-heading"><h2>ক্যাটাগরি</h2><button type="button" class="btn-primary" id="new-category-btn">নতুন ক্যাটাগরি</button></div>
      <div class="editor-list">${catalogueEditor.categories.map((category) => `
        <button type="button" class="editor-list-row" data-editor-category="${escapeHtml(category.slug)}" aria-pressed="${category.slug === selected}">
          <span><strong>${escapeHtml(category.name_bn)}</strong><small>${escapeHtml(category.name_en)}</small></span>
          <span class="editor-stock${category.is_active ? '' : ' muted'}">${category.is_active ? 'দৃশ্যমান' : 'লুকানো'}</span>
        </button>`).join('')}</div>
    </aside>
    <form class="editor-card editor-form" id="category-form">
      <div class="editor-heading"><h2>${current.slug ? escapeHtml(current.name_bn) : 'নতুন ক্যাটাগরি'}</h2></div>
      <div class="editor-grid">
        ${textField('ক্যাটাগরির নাম (বাংলা)', 'name_bn', current.name_bn, { required: true, maxlength: 90 })}
        ${textField('ক্যাটাগরির নাম (English)', 'name_en', current.name_en, { required: true, maxlength: 90 })}
        ${!current.slug ? textField('ক্যাটাগরি কোড', 'slug', '', { maxlength: 90, placeholder: 'ফাঁকা রাখলে নাম থেকে তৈরি হবে' }) : ''}
        ${textField('তালিকায় অবস্থান', 'sort_order', current.sort_order ?? catalogueEditor.categories.length, { type: 'number', min: 0, max: 9999 })}
      </div>
      ${checkField('স্টোরে ক্যাটাগরি দেখান', 'is_active', current.is_active ?? true)}
      ${saveActions('ক্যাটাগরি সেভ করুন')}
    </form>
  </div>`;
  root.querySelectorAll('[data-editor-category]').forEach((button) => button.addEventListener('click', () => renderCategoryWorkspace(root, button.dataset.editorCategory)));
  byId('new-category-btn').addEventListener('click', () => {
    renderCategoryWorkspace(root);
    byId('category-form').elements.name_bn.focus();
  });

  const form = byId('category-form');
  bindEditorSave(form, async () => {
    const body = { ...Object.fromEntries(new FormData(form)), is_active: form.elements.is_active.checked };
    const result = await adminApi('/api/admin/categories' + (current.slug ? '/' + encodeURIComponent(current.slug) : ''), {
      method: current.slug ? 'PATCH' : 'POST', body,
    });
    await loadCatalogueEditorData();
    renderCategoryWorkspace(root, result.slug);
    showEditorMessage(byId('category-form'), 'ক্যাটাগরি সেভ হয়েছে।');
  });
}

function renderSetWorkspace(root) {
  const settings = catalogueEditor.settings;
  root.innerHTML = `<div class="editor-grid set-editor-grid">${Object.entries(setLabels).map(([key, label]) => {
    const members = settings.sets[key] || [];
    const titleKey = key.replace('-', '_') + '_title';
    const title = settings.copy.bn[titleKey] || label;
    const products = [...catalogueEditor.products].sort((a, b) => (members.indexOf(a.id) + 1 || 100) - (members.indexOf(b.id) + 1 || 100));
    return `<form class="editor-card editor-form" data-catalogue-set="${key}">
      <div class="editor-heading"><h2>${escapeHtml(title)}</h2></div>
      <div class="editor-set-products">${products.map((product) => `<label class="editor-check">
        <input type="checkbox" name="members" value="${product.id}"${members.includes(product.id) ? ' checked' : ''}>
        <span>${escapeHtml(product.name_bn)}${product.is_active ? '' : ' (লুকানো)'}</span>
      </label>`).join('')}</div>
      ${saveActions('সেট সেভ করুন')}
    </form>`;
  }).join('')}</div>`;
  root.querySelectorAll('[data-catalogue-set]').forEach((form) => {
    bindEditorSave(form, async () => {
      const key = form.dataset.catalogueSet;
      const product_ids = new FormData(form).getAll('members').map(Number);
      await adminApi('/api/admin/sets/' + key, { method: 'PATCH', body: { product_ids } });
      catalogueEditor.settings.sets[key] = product_ids;
    });
  });
}

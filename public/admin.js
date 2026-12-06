/**
 * POLO mart — Admin Dashboard Controller
 * Secure Authentication, Order Management, Inventory & WhatsApp Workflows
 */

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (character) => entities[character]);
}

let currentAdminUser = null;
let adminOrdersCache = [];
let adminStore = {};
const maxImageUploadBytes = Number(document.querySelector('meta[name="admin-image-limit"]')?.content || 5 * 1024 * 1024);
const byId = (id) => document.getElementById(id);
const adminPages = {
  orders: 'অর্ডার ব্যবস্থাপনা',
  products: 'পণ্য ব্যবস্থাপনা',
  website: 'ওয়েবসাইট সেটিংস',
};
const setLabels = {
  'bundle-duo': 'পোলো ডুও',
  'bundle-daily': 'এভরিডে এসেনশিয়ালস',
  'bundle-complete': 'কমপ্লিট লুক কম্বো',
  'look-smart': 'পোলো ও চিনো',
  'look-weekend': 'উইকেন্ড লুক',
  'look-city': 'সিটি ক্যাজুয়াল',
};

async function adminApi(path, options = {}) {
  const { body, ...rest } = options;
  const upload = body instanceof File;
  const response = await fetch(path, {
    ...rest,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': upload ? body.type : 'application/json', ...rest.headers },
      body: upload ? body : JSON.stringify(body),
    }),
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401) showLoginForm();
    const error = new Error(data.error || 'কাজটি সম্পন্ন হয়নি। আবার চেষ্টা করুন।');
    error.status = response.status;
    throw error;
  }
  return data;
}

function applyAdminBrand(settings) {
  adminStore = settings;
  document.querySelectorAll('[data-admin-brand]').forEach((element) => { element.textContent = settings.brand_name_bn; });
  document.querySelectorAll('[data-admin-logo]').forEach((image) => {
    image.src = settings.logo;
    image.alt = settings.brand_name_bn;
  });
  document.title = settings.brand_name_bn + ' | অ্যাডমিন';
}

async function refreshAdminBrand() {
  try {
    const response = await fetch('/api/settings');
    if (response.ok) applyAdminBrand(await response.json());
  } catch (error) {
    console.error('Store settings unavailable:', error);
  }
}

function textField(label, name, value = '', options = {}) {
  const { type = 'text', required = false, maxlength = 160, placeholder = '', min, max } = options;
  return `<label class="editor-field"><span>${escapeHtml(label)}</span><input name="${escapeHtml(name)}" type="${type}"
    value="${escapeHtml(value)}" maxlength="${maxlength}" placeholder="${escapeHtml(placeholder)}"${required ? ' required' : ''}
    ${min === undefined ? '' : `min="${min}"`} ${max === undefined ? '' : `max="${max}"`}></label>`;
}

function textArea(label, name, value = '', options = {}) {
  return `<label class="editor-field"><span>${escapeHtml(label)}</span><textarea name="${escapeHtml(name)}"
    rows="${options.rows || 3}" maxlength="${options.maxlength || 4000}">${escapeHtml(value)}</textarea></label>`;
}

function checkField(label, name, checked) {
  return `<label class="editor-check"><input type="checkbox" name="${escapeHtml(name)}"${checked ? ' checked' : ''}> <span>${escapeHtml(label)}</span></label>`;
}

function selectField(label, name, selected, options) {
  return `<label class="editor-field"><span>${escapeHtml(label)}</span><select name="${escapeHtml(name)}">
    ${options.map(([value, text]) => `<option value="${escapeHtml(value)}"${String(value) === String(selected) ? ' selected' : ''}>${escapeHtml(text)}</option>`).join('')}
  </select></label>`;
}

function imageField(label, name, value = '', required = false) {
  return `<div class="editor-image-field">
    <img class="editor-image-preview" alt=""${value ? ` src="${escapeHtml(value)}"` : ' hidden'}>
    <div>${textField(label, name, value, { required, maxlength: 600, placeholder: 'ছবি আপলোড করুন বা HTTPS লিংক দিন' })}
      <label class="editor-upload">ছবি আপলোড<input type="file" accept="image/jpeg,image/png,image/webp"></label>
      <small class="editor-image-status" role="status"></small>
    </div>
  </div>`;
}

function bindImageFields(root) {
  root.querySelectorAll('.editor-image-field').forEach((field) => {
    if (field.dataset.bound) return;
    field.dataset.bound = 'true';
    const input = field.querySelector('input[type="text"]');
    const file = field.querySelector('input[type="file"]');
    const preview = field.querySelector('img');
    const status = field.querySelector('small');

    function previewImage() {
      const url = input.value.trim();
      const allowed = /^\/(assets|uploads)\//.test(url) || /^https:\/\//i.test(url);
      preview.hidden = !allowed;
      if (allowed) preview.src = url;
    }

    input.addEventListener('change', previewImage);
    file.addEventListener('change', async () => {
      if (!file.files[0]) return;
      if (file.files[0].size > maxImageUploadBytes) {
        status.textContent = `ছবির আকার ${maxImageUploadBytes === 1500000 ? '1.5 MB' : '5 MB'}-এর বেশি হতে পারবে না।`;
        file.value = '';
        return;
      }
      file.disabled = true;
      status.textContent = 'আপলোড হচ্ছে…';
      try {
        const { url } = await adminApi('/api/admin/images', { method: 'POST', body: file.files[0] });
        input.value = url;
        previewImage();
        status.textContent = 'ছবি প্রস্তুত। ফর্ম সেভ করুন।';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        file.value = '';
        file.disabled = false;
      }
    });
  });
}

function showEditorMessage(form, message, error = false) {
  const status = form.querySelector('[data-form-status]');
  status.textContent = message;
  status.classList.toggle('editor-error', error);
}

function bindEditorSave(form, save) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.querySelector('input[type="file"]:disabled')) {
      showEditorMessage(form, 'ছবি আপলোড শেষ হলে আবার সেভ করুন।', true);
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    showEditorMessage(form, 'সেভ হচ্ছে…');
    try {
      await save(form);
      showEditorMessage(form, 'পরিবর্তন সেভ হয়েছে।');
      showToast('পরিবর্তন সেভ হয়েছে।');
    } catch (error) {
      showEditorMessage(form, error.message, true);
    } finally {
      button.disabled = false;
    }
  });
}

function saveActions(label = 'সেভ করুন') {
  return `<div class="editor-actions">
    <button type="submit" class="btn-primary">${escapeHtml(label)}</button>
    <span data-form-status role="status"></span>
  </div>`;
}

document.addEventListener('DOMContentLoaded', () => {
  checkAdminSession();
  initLoginForm();
  refreshAdminBrand();
});

// Check if active session exists
async function checkAdminSession() {
  try {
    const res = await fetch('/api/admin/me');
    if (res.ok) {
      const data = await res.json();
      currentAdminUser = data.user;
      showAdminDashboard();
    } else {
      showLoginForm();
    }
  } catch (err) {
    showLoginForm();
  }
}

function showLoginForm() {
  byId('admin-login-view').hidden = false;
  byId('admin-app-view').hidden = true;
}

function showAdminDashboard() {
  byId('admin-login-view').hidden = true;
  byId('admin-app-view').hidden = false;
  byId('admin-user-display').textContent = currentAdminUser.username;
  const route = location.pathname.split('/')[2];
  const page = Object.hasOwn(adminPages, route) ? route : 'orders';
  byId('admin-page-title').textContent = adminPages[page];
  for (const key of Object.keys(adminPages)) {
    byId('tab-content-' + key).hidden = key !== page;
    const link = document.querySelector(`[data-admin-page="${key}"]`);
    link.classList.toggle('active', key === page);
    if (key === page) link.setAttribute('aria-current', 'page');
  }
  byId('admin-orders-stats').hidden = page !== 'orders';
  if (page === 'products') initCatalogueEditor();
  if (page === 'website') initWebsiteEditor();
  if (page === 'orders') {
    loadAdminStats();
    loadAdminOrders();
  }
}

// Login Handler
function initLoginForm() {
  const form = document.getElementById('admin-login-form');
  const accessAuthMode = document.querySelector('meta[name="admin-auth-mode"]')?.content === 'cloudflare-access';
  if (accessAuthMode) {
    form.innerHTML = `
      <p class="login-footer-hint">Cloudflare Access দিয়ে সাইন ইন সম্পন্ন হয়েছে। অ্যাডমিন ড্যাশবোর্ড খুলতে নিচের বাটনে চাপ দিন।</p>
      <button type="submit" id="login-submit-btn" class="login-btn">ড্যাশবোর্ডে যান</button>`;
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('login-submit-btn');

    btn.disabled = true;
    btn.textContent = accessAuthMode ? 'যাচাই হচ্ছে...' : 'লগইন হচ্ছে...';

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(accessAuthMode ? {} : {
          username: document.getElementById('login-username').value,
          password: document.getElementById('login-password').value,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Login failed');
      }

      currentAdminUser = data.user;
      form.reset();
      showToast('লগইন সফল হয়েছে!');
      showAdminDashboard();
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = accessAuthMode ? 'ড্যাশবোর্ডে যান' : 'লগইন করুন (Secure Login)';
    }
  });
}

// Logout Handler
async function handleAdminLogout() {
  try {
    await fetch('/api/admin/logout', { method: 'POST' });
    currentAdminUser = null;
    showToast('লগআউট সম্পন্ন হয়েছে');
    showLoginForm();
  } catch (err) {
    console.error('Logout error:', err);
  }
}
window.handleAdminLogout = handleAdminLogout;

// Fetch Dashboard Stats
async function loadAdminStats() {
  try {
    const res = await fetch('/api/admin/stats');
    if (!res.ok) return;
    const data = await res.json();

    document.getElementById('stat-total-orders').textContent = data.total_orders;
    document.getElementById('stat-pending-orders').textContent = data.pending_orders;
    document.getElementById('stat-revenue').textContent = `৳${data.total_revenue}`;
    document.getElementById('stat-low-stock').textContent = data.low_stock_count;
  } catch (err) {
    console.error('Failed to load stats:', err);
  }
}

// Load Orders List
async function loadAdminOrders() {
  const statusEl = document.getElementById('order-filter-status');
  const searchEl = document.getElementById('order-search-input');
  const status = statusEl ? statusEl.value : '';
  const search = searchEl ? searchEl.value : '';
  const tbody = document.getElementById('admin-orders-tbody');
  if (!tbody) return;

  tbody.innerHTML = '<tr><td colspan="9" style="text-align: center; padding: 24px;">লোড হচ্ছে...</td></tr>';

  try {
    const query = new URLSearchParams({ status, search });
    const res = await fetch(`/api/admin/orders?${query}`);
    if (!res.ok) throw new Error('Failed to load orders');

    const orders = await res.json();
    adminOrdersCache = orders;

    if (orders.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" style="text-align: center; padding: 24px; color: var(--c-text-muted);">কোনো অর্ডার পাওয়া যায়নি।</td></tr>';
      return;
    }

    tbody.innerHTML = orders.map((o) => {
      const dateStr = new Date(o.created_at).toLocaleDateString('bn-BD', {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
      const itemsCount = o.items ? o.items.reduce((sum, i) => sum + i.quantity, 0) : 0;

      return `
        <tr>
          <td><strong style="color: var(--c-forest-dark);">${o.order_code}</strong></td>
          <td style="font-size: 0.82rem; color: var(--c-text-secondary);">${dateStr}</td>
          <td>
            <strong>${escapeHtml(o.customer_name)}</strong><br>
            <small style="color: var(--c-forest-green); font-weight: 600;">${o.customer_phone}</small>
          </td>
          <td>
            <span style="font-size: 0.8rem;">${escapeHtml(o.zone_name_bn || adminStore.delivery?.zones.find((zone) => zone.id === o.delivery_zone)?.name_bn || o.delivery_zone)}</span>
          </td>
          <td>${itemsCount} টি</td>
          <td><strong style="color: var(--c-maroon);">৳${o.total_amount}</strong></td>
          <td>
            <span style="font-size: 0.78rem; text-transform: uppercase; font-weight: 700;">${escapeHtml(o.payment_name_bn || adminStore.payments?.[o.payment_method]?.name_bn || o.payment_method)}</span><br>
            <small style="color: ${o.payment_status === 'paid' ? 'var(--c-success)' : 'var(--c-warning)'};">${escapeHtml(o.payment_status)}</small>
          </td>
          <td>
            <span class="status-badge status-${escapeHtml(o.order_status)}">${escapeHtml(o.order_status)}</span>
          </td>
          <td>
            <button type="button" class="btn-secondary" style="padding: 4px 10px; font-size: 0.8rem;" onclick="viewAdminOrderDetails(${o.id})">
              বিস্তারিত ও আপডেট
            </button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error('Error loading orders:', err);
    tbody.innerHTML = '<tr><td colspan="9" style="text-align: center; color: var(--c-danger);">অর্ডার লোড করতে সমস্যা হয়েছে।</td></tr>';
  }
}
window.loadAdminOrders = loadAdminOrders;

// View Order Details & Action Modal
window.viewAdminOrderDetails = function(orderId) {
  const o = adminOrdersCache.find((ord) => ord.id === orderId);
  if (!o) return;

  document.getElementById('admin-modal-order-code').textContent = `অর্ডার: ${o.order_code}`;
  const body = document.getElementById('admin-modal-order-body');

  const itemsHtml = o.items.map((i) => `
    <div style="display: flex; justify-content: space-between; font-size: 0.9rem; padding: 6px 0; border-bottom: 1px dashed var(--c-border-light);">
      <span>${escapeHtml(i.product_name_bn)} (${escapeHtml(i.size_label)}) x ${i.quantity}</span>
      <strong>৳${i.total_price}</strong>
    </div>
  `).join('');

  // Pre-fill WhatsApp message text for manual WhatsApp messaging
  const brand = adminStore.brand_name_bn || 'POLO mart';
  const waMessage = encodeURIComponent(
    `নমস্কার ${o.customer_name},\n${brand} থেকে আপনার অর্ডার ${o.order_code} নিশ্চিত করা হয়েছে।\nসর্বমোট বিল: ৳${o.total_amount}\nডেলিভারি ঠিকানা: ${o.delivery_address}\nধন্যবাদ, ${brand}।`
  );
  const waUrl = `https://wa.me/88${o.customer_phone}?text=${waMessage}`;

  body.innerHTML = `
    <div style="margin-bottom: 16px;">
      <p style="font-size: 0.92rem;"><strong>ক্রেতার নাম:</strong> ${escapeHtml(o.customer_name)}</p>
      <p style="font-size: 0.92rem;"><strong>মোবাইল নম্বর:</strong> <a href="tel:${o.customer_phone}" style="color: var(--c-forest-green); font-weight: 700;">${o.customer_phone}</a></p>
      <p style="font-size: 0.92rem;"><strong>ডেলিভারি ঠিকানা:</strong> ${escapeHtml(o.delivery_address)}</p>
      ${o.order_notes ? `<p style="font-size: 0.88rem; color: var(--c-text-muted);"><strong>নোট:</strong> ${escapeHtml(o.order_notes)}</p>` : ''}
    </div>

    <div style="background: var(--c-cream); border: 1px solid var(--c-border); border-radius: var(--radius-sm); padding: 12px; margin-bottom: 18px;">
      <h4 style="font-size: 0.92rem; font-weight: 700; color: var(--c-forest-dark); margin-bottom: 8px;">অর্ডারের আইটেমসমূহ:</h4>
      ${itemsHtml}
      <div style="display: flex; justify-content: space-between; margin-top: 8px; font-size: 0.88rem;">
        <span>ডেলিভারি চার্জ:</span>
        <span>৳${o.delivery_fee}</span>
      </div>
      <div style="display: flex; justify-content: space-between; font-weight: 800; font-size: 1.05rem; color: var(--c-maroon); border-top: 1px solid var(--c-border); padding-top: 6px; margin-top: 6px;">
        <span>সর্বমোট:</span>
        <span>৳${o.total_amount}</span>
      </div>
    </div>

    <!-- WhatsApp Quick Contact Fallback -->
    <div style="margin-bottom: 20px;">
      <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="whatsapp-action-btn" style="width: 100%; font-size: 0.92rem; padding: 10px;">
        💬 গ্রাহককে হোয়াটসঅ্যাপে কনফার্মেশন পাঠান
      </a>
    </div>

    <!-- Status Update Form -->
    <div style="border-top: 1px solid var(--c-border); padding-top: 16px;">
      <h4 style="font-size: 0.95rem; font-weight: 700; margin-bottom: 10px;">স্ট্যাটাস আপডেট করুন:</h4>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px;">
        <div>
          <label style="font-size: 0.82rem; font-weight: 700; display: block; margin-bottom: 4px;">অর্ডার স্ট্যাটাস</label>
          <select id="modal-status-select" class="form-select">
            <option value="pending" ${o.order_status === 'pending' ? 'selected' : ''}>Pending (অপেক্ষমান)</option>
            <option value="confirmed" ${o.order_status === 'confirmed' ? 'selected' : ''}>Confirmed (নিশ্চিত)</option>
            <option value="processing" ${o.order_status === 'processing' ? 'selected' : ''}>Processing (প্রস্তুত)</option>
            <option value="shipped" ${o.order_status === 'shipped' ? 'selected' : ''}>Shipped (কুরিয়ারে)</option>
            <option value="delivered" ${o.order_status === 'delivered' ? 'selected' : ''}>Delivered (বিতরণকৃত)</option>
            <option value="cancelled" ${o.order_status === 'cancelled' ? 'selected' : ''}>Cancelled (বাতিল)</option>
          </select>
        </div>
        <div>
          <label style="font-size: 0.82rem; font-weight: 700; display: block; margin-bottom: 4px;">পেমেন্ট স্ট্যাটাস</label>
          <select id="modal-payment-select" class="form-select">
            <option value="unpaid" ${o.payment_status === 'unpaid' ? 'selected' : ''}>Unpaid</option>
            <option value="pending_verification" ${o.payment_status === 'pending_verification' ? 'selected' : ''}>Pending Verification</option>
            <option value="paid" ${o.payment_status === 'paid' ? 'selected' : ''}>Paid (পরিশোধিত)</option>
          </select>
        </div>
      </div>

      <div style="margin-bottom: 12px;">
        <label style="font-size: 0.82rem; font-weight: 700; display: block; margin-bottom: 4px;">কমেন্ট / নোট (Audit Trail)</label>
        <input type="text" id="modal-status-comment" class="form-input" placeholder="e.g. কুরিয়ার ট্র্যাকিং নং REDX-98273">
      </div>

      <button type="button" class="btn-primary" style="width: 100%; padding: 10px;" onclick="saveAdminOrderStatus(${o.id})">
        সংরক্ষণ করুন (Save Status)
      </button>
    </div>
  `;

  document.getElementById('admin-order-modal').classList.add('active');
};

window.closeAdminOrderModal = function() {
  document.getElementById('admin-order-modal').classList.remove('active');
};

// Save Order Status
window.saveAdminOrderStatus = async function(orderId) {
  const status = document.getElementById('modal-status-select').value;
  const payment_status = document.getElementById('modal-payment-select').value;
  const comment = document.getElementById('modal-status-comment').value;

  try {
    const res = await fetch(`/api/admin/orders/${orderId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, payment_status, comment }),
    });

    if (!res.ok) throw new Error('Status update failed');

    showToast('অর্ডারের স্ট্যাটাস সফলভাবে আপডেট করা হয়েছে');
    closeAdminOrderModal();
    loadAdminStats();
    loadAdminOrders();
  } catch (err) {
    alert(err.message);
  }
};

// Orders Excel (.xlsx) Export
window.exportOrdersExcel = async function() {
  const statusEl = document.getElementById('order-filter-status');
  const searchEl = document.getElementById('order-search-input');
  const btn = document.getElementById('export-orders-excel-btn');
  const params = new URLSearchParams();
  if (statusEl && statusEl.value) params.set('status', statusEl.value);
  if (searchEl && searchEl.value.trim()) params.set('search', searchEl.value.trim());

  const query = params.toString();
  const url = `/api/admin/orders/export.xlsx${query ? `?${query}` : ''}`;
  if (btn) btn.disabled = true;

  try {
    const res = await fetch(url);
    if (res.status === 401) {
      showLoginForm();
      return;
    }
    if (!res.ok) throw new Error('Excel ফাইল তৈরি করা যায়নি।');

    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match ? match[1] : `polo-mart-orders-${new Date().toISOString().slice(0, 10)}.xlsx`;

    const link = document.createElement('a');
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    showToast('অর্ডারের Excel ফাইল ডাউনলোড হয়েছে');
  } catch (err) {
    showToast(err.message || 'Excel ডাউনলোড করা যায়নি।', true);
  } finally {
    if (btn) btn.disabled = false;
  }
};

// Database Export / Backup
window.exportDatabaseBackup = function() {
  window.open('/api/admin/export', '_blank');
};

function showToast(message, isError = false) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = isError ? 'toast error' : 'toast';
  toast.innerHTML = `<span>${isError ? '⚠️' : '✓'}</span> <span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

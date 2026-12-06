/* Billerboard MVP frontend — vanilla JS, no build step or internet needed. */
(function () {
  'use strict';

  const root = document.getElementById('root');
  const S = {
    user: null, orgs: [], org: null, settings: null, view: 'dashboard',
    authMode: 'login', resetToken: null, emailEnabled: false, sub: 'list', editId: null, flash: null,
    filters: { invFrom: '', invTo: '', invQ: '', vFrom: '', vTo: '', rFrom: '', rTo: '' },
    customers: [], items: [], rates: [], invoice: null,
    invoiceLines: [], voucher: null,
    reminders: null, rateSlots: [],
  };
  let reminderTimer = null;
  let lastReminderKey = '';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rs = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const monthStart = () => today().slice(0, 7) + '-01';
  const val = (id) => (document.getElementById(id)?.value ?? '').trim();
  const num = (id) => Number(val(id)) || 0;
  const chk = (id) => !!document.getElementById(id)?.checked;
  const fmtDate = (s) => s ? new Date(s + 'T00:00:00').toLocaleDateString('en-IN') : '';

  async function api(path, opts = {}) {
    const init = { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts };
    if (init.body && typeof init.body !== 'string') init.body = JSON.stringify(init.body);
    const res = await fetch(path, init);
    let data;
    try { data = await res.json(); } catch { data = {}; }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.data = data; err.status = res.status; throw err;
    }
    return data;
  }

  function flash(msg, kind = 'ok') {
    S.flash = { msg, kind };
    const old = document.querySelector('.toast'); if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  }

  function nav(view, sub, id) {
    S.view = view;
    if (sub !== undefined) S.sub = sub;
    if (id !== undefined) S.editId = id;
    render();
  }

  /* --------------------------- auth screen --------------------------- */
  function renderAuth() {
    const signup = S.authMode === 'signup';
    const forgot = S.authMode === 'forgot';
    const reset = S.authMode === 'reset';
    const canReset = S.emailEnabled;

    let body = '';
    if (forgot) {
      body = `
        <h2>Reset your password</h2>
        <p class="sub">Enter your account email. If it matches a store, we will send a reset link.</p>
        <form id="forgotForm">
          <label>Email address *</label><input id="aEmail" type="email" required placeholder="you@example.com" autocomplete="email" />
          <div class="hint" id="authErr" style="color:var(--danger)"></div>
          <div class="hint" id="authMsg" style="color:var(--ok)"></div>
          <button class="btn gold" style="width:100%;margin-top:18px" type="submit">Send reset link</button>
        </form>
        <p class="hint" style="margin-top:16px;text-align:center"><button type="button" class="linkbtn" data-auth="login">Back to log in</button></p>`;
    } else if (reset) {
      body = `
        <h2>Choose a new password</h2>
        <p class="sub">Set a new password for your Billerboard account.</p>
        <form id="resetForm">
          <label>New password *</label><input id="aPass" type="password" required minlength="8" placeholder="At least 8 characters" autocomplete="new-password" />
          <label>Confirm new password *</label><input id="aPass2" type="password" required minlength="8" autocomplete="new-password" />
          <div class="hint" id="authErr" style="color:var(--danger)"></div>
          <button class="btn gold" style="width:100%;margin-top:18px" type="submit">Save new password</button>
        </form>
        <p class="hint" style="margin-top:16px;text-align:center">This link is valid for 1 hour.<br><button type="button" class="linkbtn" data-auth="login">Back to log in</button></p>`;
    } else {
      body = `
        <h2>${signup ? 'Create your account' : 'Welcome back'}</h2>
        <p class="sub">${signup ? 'Set up your store in one step.' : 'Log in to your Billerboard store.'}</p>
        <form id="authForm">
          ${signup ? `
            <label>Your name</label><input id="aName" placeholder="e.g. Mohit Kumar" />
            <label>Shop / store name *</label><input id="aShop" required placeholder="e.g. Mohit Jewellers" />
          ` : ''}
          <label>Email address *</label><input id="aEmail" type="email" required placeholder="you@example.com" autocomplete="email" />
          <div style="display:flex;justify-content:space-between;align-items:baseline">
            <label>Password *</label>
            ${signup || !canReset ? '' : '<button type="button" class="linkbtn" id="forgotBtn">Forgot password?</button>'}
          </div>
          <input id="aPass" type="password" required minlength="8" placeholder="At least 8 characters" autocomplete="${signup ? 'new-password' : 'current-password'}" />
          ${signup ? '<p class="hint">You will be the owner of this store. You can add staff later.</p>' : ''}
          <div class="hint" id="authErr" style="color:var(--danger)"></div>
          <button class="btn gold" style="width:100%;margin-top:18px" type="submit">${signup ? 'Create account' : 'Log in'}</button>
        </form>`;
    }

    root.innerHTML = `
      <div class="auth-wrap">
        <div class="auth-side">
          <div class="brand">Biller<span>board</span></div>
          <h1>Jewellery billing,<br>made simple.</h1>
          <p>Set up your store once, then create GST-compliant invoices, receipt vouchers and reports — from any browser, with your data kept separate from every other store.</p>
          <ul>
            <li>Invoices with automatic CGST/SGST or IGST</li>
            <li>Receipt vouchers for advances and old gold</li>
            <li>PDF, Excel and GST JSON exports</li>
            <li>Owner and staff accounts</li>
          </ul>
        </div>
        <div class="auth-main"><div class="auth-card">
          ${reset ? '' : `<div class="auth-tabs">
            <button class="${signup ? 'ghost' : ''}" data-auth="login">Log in</button>
            <button class="${signup ? '' : 'ghost'}" data-auth="signup">Create account</button>
          </div>`}
          ${body}
          <p class="hint" style="margin-top:16px;text-align:center">Private beta · Free to use · Your data stays in your store</p>
        </div></div>
      </div>`;

    root.querySelectorAll('[data-auth]').forEach((b) => b.onclick = () => {
      S.authMode = b.dataset.auth;
      S.resetToken = null;
      history.replaceState({}, '', '/');
      renderAuth();
    });

    const forgotBtn = document.getElementById('forgotBtn');
    if (forgotBtn) forgotBtn.onclick = () => { S.authMode = 'forgot'; renderAuth(); };

    const forgotForm = document.getElementById('forgotForm');
    if (forgotForm) forgotForm.onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('authErr');
      const msgEl = document.getElementById('authMsg');
      errEl.textContent = ''; msgEl.textContent = '';
      try {
        const data = await api('/api/auth/password-reset/request', { method: 'POST', body: { email: val('aEmail') } });
        msgEl.textContent = data.message || 'If the email exists, a reset link has been sent.';
        if (data.dev_token) {
          const link = document.createElement('a');
          link.href = `/?reset=${encodeURIComponent(data.dev_token)}`;
          link.textContent = ' Open development reset link';
          msgEl.appendChild(link);
        }
      } catch (err) { errEl.textContent = err.message; }
    };

    const resetForm = document.getElementById('resetForm');
    if (resetForm) resetForm.onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('authErr');
      errEl.textContent = '';
      if (val('aPass') !== val('aPass2')) { errEl.textContent = 'Passwords do not match.'; return; }
      try {
        await api('/api/auth/password-reset/confirm', { method: 'POST', body: { token: S.resetToken, password: val('aPass') } });
        S.resetToken = null;
        S.authMode = 'login';
        history.replaceState({}, '', '/');
        renderAuth();
        flash('Password updated. Please log in.');
      } catch (err) { errEl.textContent = err.message; }
    };

    const authForm = document.getElementById('authForm');
    if (!authForm) return;
    authForm.onsubmit = async (e) => {
      e.preventDefault();
      document.getElementById('authErr').textContent = '';
      try {
        const payload = signup
          ? { name: val('aName'), shop_name: val('aShop'), email: val('aEmail'), password: val('aPass') }
          : { email: val('aEmail'), password: val('aPass') };
        const data = await api(`/api/auth/${signup ? 'signup' : 'login'}`, { method: 'POST', body: payload });
        S.user = data.user;
        await bootstrap();
        flash(signup ? 'Account created. Complete your store details below.' : `Welcome back, ${data.user.name || data.user.email}!`);
        if (signup) nav('settings');
      } catch (err) {
        document.getElementById('authErr').textContent = err.message;
      }
    };
  }

  async function bootstrap() {
    const me = await api('/api/auth/me');
    if (!me.user) { S.user = null; S.orgs = []; return false; }
    S.user = me.user; S.orgs = me.organizations;
    if (!S.orgs.length) throw new Error('No active store for this account');
    S.org = S.orgs[0];
    const store = await api('/api/store');
    S.settings = store.settings; S.org = store.org;
    await loadMaster();
    startReminderTimer();
    refreshReminders();
    return true;
  }

  async function loadMaster() {
    const [customers, items, rates, reminders] = await Promise.all([
      api('/api/customers'), api('/api/items'), api('/api/rates'), api('/api/rate-reminders'),
    ]);
    S.customers = customers; S.items = items; S.rates = rates.rates || rates;
    S.reminders = reminders; S.rateSlots = reminders.slots || [];
  }

  /* --------------------------- app shell ----------------------------- */
  const NAV = [
    ['dashboard', 'Overview'], ['invoices', 'Invoices'], ['vouchers', 'Receipt Vouchers'],
    ['customers', 'Customers'], ['items', 'Items & Rates'], ['settings', 'Store Settings'], ['reports', 'GST Reports'],
  ];

  function shell(body, heading, sub) {
    root.innerHTML = `
      <div class="shell">
        <aside class="sidebar">
          <div class="brand">Biller<span>board</span></div>
          <nav>${NAV.map(([v, label]) => `<a data-nav="${v}" class="${S.view === v ? 'active' : ''}"><span>${label}</span></a>`).join('')}</nav>
          <div class="foot">
            <div>${esc(S.user?.name || S.user?.email || '')}</div>
            <div class="muted">${esc(S.org?.role || '')}</div>
            <button class="btn sm" id="logoutBtn">Log out</button>
          </div>
        </aside>
        <div class="main">
          <div class="topbar"><h1>${esc(heading)}</h1><div class="store">${esc(S.settings?.shop_name || S.org?.name || '')} ${S.org ? `· ${esc(S.org.role)}` : ''}</div></div>
          <div class="content">${sub || ''}${body}</div>
        </div>
      </div>`;
    root.querySelectorAll('[data-nav]').forEach((a) => a.onclick = () => { S.editId = null; nav(a.dataset.nav, 'list'); });
    document.getElementById('logoutBtn').onclick = async () => {
      await api('/api/auth/logout', { method: 'POST' });
      S.user = null; S.org = null; S.settings = null; renderAuth();
    };
  }

  function setupBanner() {
    if (!S.settings || (S.settings.shop_name && S.settings.shop_gstin && S.settings.shop_address)) return '';
    return `<div class="alert warn">⚠ Your store setup is incomplete. Add your shop name, GSTIN and address in
      <a href="#" data-nav="settings" style="font-weight:700">Store Settings</a> before creating real invoices.</div>`;
  }

  function rateReminderBanner() {
    if (!S.reminders || !['owner','admin'].includes(S.org?.role)) return '';
    const due = (S.reminders.reminders || []).filter((r) => r.due);
    if (!due.length) return '';
    const r = due[0];
    const more = due.length > 1 ? ` (+${due.length - 1} more)` : '';
    return `<div class="alert warn" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <b>🔔 Rate reminder: ${esc(r.label)} (${esc(r.time)} IST)${esc(more)}</b>
      <span class="muted small">Check today's gold/silver rates and update if needed. (This reminder appears inside the logged-in portal.)</span>
      <button class="btn sm gold" data-nav="items">Update rates</button>
      <button class="btn sm" data-rem-action="snooze" data-rem-slot="${esc(r.id)}" data-minutes="30">Snooze 30 min</button>
      <button class="btn sm" data-rem-action="snooze" data-rem-slot="${esc(r.id)}" data-minutes="60">Snooze 1 hr</button>
      <button class="btn sm ghost" data-rem-action="nochange" data-rem-slot="${esc(r.id)}">No change</button>
    </div>`;
  }

  async function handleReminderAction(btn) {
    const slot = btn.dataset.remSlot;
    const action = btn.dataset.remAction;
    const minutes = Number(btn.dataset.minutes) || 60;
    try {
      await api(`/api/rate-reminders/${encodeURIComponent(slot)}/action`, {
        method: 'POST', body: { action, minutes },
      });
      const reminders = await api('/api/rate-reminders');
      S.reminders = reminders; S.rateSlots = reminders.slots || [];
      flash(action === 'snooze' ? `Snoozed for ${minutes} minutes` : 'Reminder cleared');
      await render();
    } catch (e) { flash(e.message, 'err'); }
  }

  async function refreshReminders() {
    if (!S.user || !['owner', 'admin'].includes(S.org?.role)) return;
    try {
      const reminders = await api('/api/rate-reminders');
      S.reminders = reminders; S.rateSlots = reminders.slots || [];
      const due = (reminders.reminders || []).filter((r) => r.due);
      const key = due.map((r) => `${r.id}:${r.status}`).join('|');
      if (due.length && key !== lastReminderKey) {
        lastReminderKey = key;
        flash(`Rate check due: ${due.map((r) => r.label).join(', ')}`);
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification('MOJERAZZ rate check', {
            body: `${due.map((r) => r.label).join(', ')} — update the rate portal if needed.`,
          });
        }
      }
      if (!due.length) lastReminderKey = '';
      if (S.view === 'dashboard' || S.view === 'items') render();
    } catch { /* stay silent; the portal remains usable */ }
  }

  function startReminderTimer() {
    if (reminderTimer) return;
    reminderTimer = setInterval(refreshReminders, 60 * 1000);
  }

  /* --------------------------- dashboard ----------------------------- */
  async function viewDashboard() {
    const to = today(), from = monthStart();
    const [invs, vouchers] = await Promise.all([
      api(`/api/invoices?from=${from}&to=${to}`), api(`/api/vouchers?from=${from}&to=${to}`),
    ]);
    const sum = (arr, k) => arr.reduce((a, v) => a + (Number(v[k]) || 0), 0);
    const recent = invs.slice(0, 8);
    shell(`
      ${setupBanner()}
      ${rateReminderBanner()}
      <div class="grid g4" style="margin-bottom:18px">
        <div class="stat"><div class="label">Invoices this month</div><div class="value">${invs.length}</div></div>
        <div class="stat"><div class="label">Invoiced value</div><div class="value">${rs(sum(invs, 'total_amount'))}</div></div>
        <div class="stat gold"><div class="label">GST collected</div><div class="value">${rs(sum(invs, 'cgst') + sum(invs, 'sgst') + sum(invs, 'igst'))}</div></div>
        <div class="stat"><div class="label">Receipt vouchers</div><div class="value">${vouchers.length}</div></div>
      </div>
      <div class="card">
        <div class="row-actions" style="justify-content:space-between;align-items:center;margin-bottom:12px">
          <h2 style="margin:0">Quick actions</h2>
        </div>
        <div class="row-actions">
          <button class="btn gold" data-nav="invoices" data-sub="new">＋ New invoice</button>
          <button class="btn" data-nav="vouchers" data-sub="new">＋ New receipt voucher</button>
          <button class="btn ghost" data-nav="customers">Add customer</button>
          <button class="btn ghost" data-nav="items">Update today's rates</button>
          <button class="btn ghost" data-nav="reports">GST reports</button>
        </div>
      </div>
      <div class="card">
        <h2>Recent invoices</h2>
        ${recent.length ? `<div class="table-wrap"><table><thead><tr><th>No.</th><th>Date</th><th>Customer</th><th class="num">Taxable</th><th class="num">GST</th><th class="num">Total</th><th></th></tr></thead><tbody>
          ${recent.map((v) => `<tr><td class="mono">${esc(v.invoice_no)}</td><td>${fmtDate(v.invoice_date)}</td><td>${esc(v.customer_name)}</td><td class="num">${rs(v.taxable_value)}</td><td class="num">${rs(Number(v.cgst) + Number(v.sgst) + Number(v.igst))}</td><td class="num"><b>${rs(v.total_amount)}</b></td>
          <td><button class="btn sm ghost" data-pdf="${v.id}" data-kind="invoice">PDF</button></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">No invoices yet this month. Create your first invoice above.</p>'}
      </div>`, 'Overview');
    bindNavLinks();
    root.querySelectorAll('[data-pdf]').forEach((b) => b.onclick = () => downloadPDF(b.dataset.kind, b.dataset.pdf));
    root.querySelectorAll('[data-rem-action]').forEach((b) => b.onclick = () => handleReminderAction(b));
  }

  function bindNavLinks() {
    root.querySelectorAll('[data-nav]').forEach((a) => a.onclick = (e) => { e.preventDefault(); S.editId = null; nav(a.dataset.nav, a.dataset.sub || 'list'); });
    root.querySelectorAll('[data-rem-action]').forEach((b) => b.onclick = () => handleReminderAction(b));
  }

  function downloadPDF(kind, id) {
    window.open(`/api/${kind === 'invoice' ? 'invoices' : 'vouchers'}/${id}/pdf`, '_blank');
  }

  /* --------------------------- invoices ------------------------------ */
  async function viewInvoices() {
    if (S.sub === 'new' || S.sub === 'edit') return invoiceForm();
    const from = val('fFrom') || S.filters.invFrom || monthStart();
    const to = val('fTo') || S.filters.invTo || today();
    const q = val('fQ') || S.filters.invQ || '';
    const list = await api(`/api/invoices?from=${from}&to=${to}&q=${encodeURIComponent(q)}`);
    shell(`
      ${setupBanner()}
      <div class="card">
        <div class="toolbar">
          <div class="field"><label>From</label><input type="date" id="fFrom" value="${from}" /></div>
          <div class="field"><label>To</label><input type="date" id="fTo" value="${to}" /></div>
          <div class="field"><label>Search no. / customer</label><input id="fQ" value="${esc(q)}" placeholder="Search…" /></div>
          <button class="btn ghost" id="filterBtn">Filter</button>
          <div class="spacer"></div>
          <button class="btn gold" data-nav="invoices" data-sub="new">＋ New invoice</button>
        </div>
        ${list.length ? `<div class="table-wrap"><table><thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>Place of supply</th><th class="num">Taxable</th><th class="num">GST</th><th class="num">Total</th><th>Actions</th></tr></thead><tbody>
          ${list.map((v) => `<tr><td class="mono">${esc(v.invoice_no)}</td><td>${fmtDate(v.invoice_date)}</td><td>${esc(v.customer_name)}</td><td>${esc(v.customer_state || '-')} (${esc(v.customer_state_code || '-')})</td>
          <td class="num">${rs(v.taxable_value)}</td><td class="num">${rs(Number(v.cgst) + Number(v.sgst) + Number(v.igst))}</td><td class="num"><b>${rs(v.total_amount)}</b></td>
          <td><div class="row-actions"><button class="btn sm ghost" data-pdf="${v.id}" data-kind="invoice">PDF</button><button class="btn sm ghost" data-edit="${v.id}">Edit</button>${['owner','admin'].includes(S.org?.role) ? `<button class="btn sm danger" data-del="${v.id}">Del</button>` : ''}</div></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">No invoices found for this period.</p>'}
      </div>`, 'Invoices');
    bindNavLinks();
    document.getElementById('filterBtn').onclick = () => {
      S.filters.invFrom = val('fFrom'); S.filters.invTo = val('fTo'); S.filters.invQ = val('fQ');
      nav('invoices', 'list');
    };
    root.querySelectorAll('[data-pdf]').forEach((b) => b.onclick = () => downloadPDF('invoice', b.dataset.pdf));
    root.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => nav('invoices', 'edit', b.dataset.edit));
    root.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
      if (!confirm('Delete this invoice? This cannot be undone.')) return;
      try { await api(`/api/invoices/${b.dataset.del}`, { method: 'DELETE' }); flash('Invoice deleted'); nav('invoices', 'list'); }
      catch (e) { flash(e.message, 'err'); }
    });
  }

  function rateFor(item) {
    const r = S.rates.find((x) => x.metal === item.metal && x.purity === item.purity);
    return r ? Number(r.rate_per_gram) || 0 : 0;
  }

  async function invoiceForm() {
    const editing = S.sub === 'edit' && S.editId;
    let inv = null;
    if (editing) inv = await api(`/api/invoices/${S.editId}`);
    const b = inv || {};
    S.invoiceLines = inv ? inv.items.map((it) => ({ ...it })) : [{ description: '', hsn: '7113', metal: 'Gold', purity: '22K', net_weight: 1, rate: rateFor({ metal: 'Gold', purity: '22K' }), making_charge: 0, making_charge_type: 'fixed', quantity: 1, unit: 'GRM', gst_rate: 3 }];

    shell(`
      ${setupBanner()}
      <div class="card">
        <h2>${editing ? `Edit invoice ${esc(b.invoice_no)}` : 'New GST invoice'}</h2>
        <div class="grid g4">
          <div><label>Invoice date *</label><input type="date" id="iDate" value="${b.invoice_date || today()}" /></div>
          <div><label>Payment mode</label><select id="iPay">${['Cash','UPI','Bank Transfer','Cheque','Card','Credit'].map((x) => `<option ${String(b.payment_mode || 'Cash') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
          <div><label>Customer (optional)</label><select id="iCustomer"><option value="">— Enter manually —</option>${S.customers.map((c) => `<option value="${c.id}" ${b.customer_id == c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
          <div><label>Amount paid (₹)</label><input type="number" id="iPaid" step="0.01" value="${b.amount_paid || 0}" /></div>
        </div>
      </div>
      <div class="card">
        <h2>Customer / recipient</h2>
        <div class="grid g3">
          <div><label>Name *</label><input id="iName" value="${esc(b.customer_name || '')}" /></div>
          <div><label>Phone</label><input id="iPhone" value="${esc(b.customer_phone || '')}" /></div>
          <div><label>GSTIN (if registered)</label><input id="iGstin" value="${esc(b.customer_gstin || '')}" /></div>
          <div><label>PAN (cash ≥ ₹50,000)</label><input id="iPan" maxlength="10" value="${esc(b.customer_pan || '')}" placeholder="ABCDE1234F" /></div>
          <div><label>State / place of supply *</label><input id="iState" value="${esc(b.customer_state || S.settings?.shop_state || '')}" placeholder="Haryana" /></div>
          <div><label>State code *</label><input id="iStateCode" value="${esc(b.customer_state_code || S.settings?.shop_state_code || '')}" placeholder="06" /></div>
          <div style="grid-column:1/-1"><label>Address *</label><textarea id="iAddress" placeholder="Full address of the customer">${esc(b.customer_address || '')}</textarea></div>
          <div style="grid-column:1/-1"><label>Delivery address (Rule 46(e), if different)</label><textarea id="iDelivery" placeholder="Required for unregistered buyers above ₹50,000 when strict mode is on">${esc(b.delivery_address || '')}</textarea></div>
        </div>
      </div>
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0">Line items</h2><button class="btn sm ghost" id="addLine">＋ Add line</button></div>
        <div id="lines"></div>
        <div class="grid g3" style="margin-top:12px">
          <div><label>Invoice-level discount (₹)</label><input type="number" id="iDiscount" step="0.01" value="${b.discount || 0}" /></div>
          <div><label>Old gold adjustment (₹)</label><input type="number" id="iOldGold" step="0.01" value="${b.old_gold_amount || 0}" /></div>
          <div><label>Notes (internal)</label><input id="iNotes" value="${esc(b.notes || '')}" /></div>
        </div>
        <div class="totals" id="totals"></div>
        <div style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
          <button class="btn gold" id="saveInvoice">${editing ? 'Save changes' : 'Create invoice'}</button>
          <button class="btn ghost" data-nav="invoices" data-sub="list">Cancel</button>
          <span id="formErr" class="muted small"></span>
        </div>
      </div>
      ${editing ? `<div class="card"><h3>Export / share</h3><div class="row-actions"><button class="btn" data-pdf="${b.id}" data-kind="invoice">Download PDF</button>
        <button class="btn ghost" id="whatsappBtn">Share summary on WhatsApp</button></div></div>` : ''}`, editing ? `Editing: ${esc(b.invoice_no)}` : 'New invoice');
    bindNavLinks();
    if (editing) root.querySelectorAll('[data-pdf]').forEach((x) => x.onclick = () => downloadPDF('invoice', x.dataset.pdf));
    renderLines();
    document.getElementById('addLine').onclick = () => { S.invoiceLines.push(blankLine()); renderLines(); recalc(); };
    document.getElementById('iCustomer').onchange = (e) => {
      const c = S.customers.find((x) => x.id == e.target.value); if (!c) return;
      document.getElementById('iName').value = c.name || '';
      document.getElementById('iPhone').value = c.phone || '';
      document.getElementById('iGstin').value = c.gstin || '';
      document.getElementById('iPan').value = c.pan || '';
      document.getElementById('iState').value = c.state || '';
      document.getElementById('iStateCode').value = c.state_code || '';
      document.getElementById('iAddress').value = c.address || '';
    };
    document.getElementById('saveInvoice').onclick = () => saveInvoice(editing);
    const wa = document.getElementById('whatsappBtn');
    if (wa) wa.onclick = () => {
      const text = `Invoice ${b.invoice_no} dated ${fmtDate(b.invoice_date)} — ${b.customer_name}. Total ${rs(b.total_amount)}. Thank you for your visit and Have a nice day.`;
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
    };
    recalc();
  }

  function blankLine() {
    return { description: '', hsn: '7113', metal: 'Gold', purity: '22K', net_weight: 1, rate: rateFor({ metal: 'Gold', purity: '22K' }), making_charge: 0, making_charge_type: 'fixed', quantity: 1, unit: 'GRM', gst_rate: 3 };
  }

  function renderLines() {
    const host = document.getElementById('lines'); if (!host) return;
    host.innerHTML = S.invoiceLines.map((l, i) => `
      <div class="line-item" data-line="${i}">
        <div class="line-head"><strong>Item ${i + 1}</strong><button class="btn sm danger" data-remove="${i}">Remove</button></div>
        <div class="grid g4">
          <div style="grid-column:span 2"><label>Catalogue item (autofills)</label><select data-f="catalog" data-i="${i}"><option value="">— Custom —</option>${S.items.map((it) => `<option value="${it.id}" ${l.item_id == it.id ? 'selected' : ''}>${esc(it.name)} · ${esc(it.metal)} ${esc(it.purity)}</option>`).join('')}</select></div>
          <div><label>Description *</label><input data-f="description" data-i="${i}" value="${esc(l.description)}" /></div>
          <div><label>HSN *</label><input data-f="hsn" data-i="${i}" value="${esc(l.hsn || '7113')}" /></div>
          <div><label>Metal</label><select data-f="metal" data-i="${i}">${['Gold','Silver','Platinum','Diamond','Other'].map((m) => `<option ${l.metal === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
          <div><label>Purity</label><input data-f="purity" data-i="${i}" value="${esc(l.purity || '')}" placeholder="22K / 925" /></div>
          <div><label>Net weight (g)</label><input type="number" step="0.001" data-f="net_weight" data-i="${i}" value="${l.net_weight}" /></div>
          <div><label>Rate / gram (₹)</label><input type="number" step="0.01" data-f="rate" data-i="${i}" value="${l.rate}" /></div>
          <div><label>Making charge</label><input type="number" step="0.01" data-f="making_charge" data-i="${i}" value="${l.making_charge}" /></div>
          <div><label>Making type</label><select data-f="making_charge_type" data-i="${i}"><option value="fixed" ${l.making_charge_type === 'fixed' ? 'selected' : ''}>₹ fixed</option><option value="percent" ${l.making_charge_type === 'percent' ? 'selected' : ''}>% of metal</option></select></div>
          <div><label>Qty</label><input type="number" step="0.001" data-f="quantity" data-i="${i}" value="${l.quantity}" /></div>
          <div><label>Unit</label><input data-f="unit" data-i="${i}" value="${esc(l.unit || 'GRM')}" /></div>
          <div><label>GST %</label><input type="number" step="0.01" data-f="gst_rate" data-i="${i}" value="${l.gst_rate}" /></div>
        </div>
      </div>`).join('');
    host.querySelectorAll('[data-remove]').forEach((btn) => btn.onclick = () => {
      if (S.invoiceLines.length === 1) return flash('Keep at least one line item', 'err');
      S.invoiceLines.splice(Number(btn.dataset.remove), 1); renderLines(); recalc();
    });
    host.querySelectorAll('[data-f]').forEach((el) => el.onchange = () => {
      const i = Number(el.dataset.i), f = el.dataset.f;
      if (f === 'catalog') {
        const it = S.items.find((x) => x.id == el.value);
        if (it) {
          Object.assign(S.invoiceLines[i], {
            item_id: it.id, description: it.name, hsn: it.hsn, metal: it.metal, purity: it.purity,
            rate: rateFor(it) || Number(it.rate) || 0, making_charge: Number(it.making_charge) || 0,
            making_charge_type: it.making_charge_type, gst_rate: Number(it.gst_rate) || 3,
            net_weight: Number(it.net_weight) || 1, unit: it.unit || 'GRM',
          });
          renderLines();
          recalc();
        }
        return;
      }
      S.invoiceLines[i][f] = ['net_weight','rate','making_charge','quantity','gst_rate'].includes(f) ? Number(el.value) || 0 : el.value;
      if (f === 'metal' || f === 'purity') S.invoiceLines[i].rate = rateFor(S.invoiceLines[i]) || 0;
      recalc();
    });
  }

  function calculateInvoice() {
    const lines = S.invoiceLines.map((it) => {
      const metalValue = r2((Number(it.net_weight) || 0) * (Number(it.rate) || 0));
      const making = it.making_charge_type === 'percent' ? r2((metalValue * (Number(it.making_charge) || 0)) / 100) : r2(Number(it.making_charge) || 0);
      const raw = r2((metalValue + making) * (Number(it.quantity) || 1));
      return { ...it, _raw: raw, _taxable: raw };
    });
    const rawTotal = lines.reduce((a, l) => a + l._raw, 0);
    const discount = Math.min(r2(num('iDiscount')), rawTotal);
    const factor = rawTotal > 0 ? (rawTotal - discount) / rawTotal : 1;
    const stateCode = val('iStateCode').toUpperCase();
    const shopCode = String(S.settings?.shop_state_code || '').toUpperCase();
    const interstate = !!(stateCode && shopCode && stateCode !== shopCode);
    lines.forEach((l) => {
      l.taxable_amount = r2(l._raw * factor);
      const gst = r2((l.taxable_amount * (Number(l.gst_rate) || 0)) / 100);
      l.cgst = interstate ? 0 : r2(gst / 2); l.sgst = interstate ? 0 : r2(gst - l.cgst); l.igst = interstate ? gst : 0;
      l.amount = r2(l.taxable_amount + gst);
    });
    const sum = (k) => r2(lines.reduce((a, l) => a + (Number(l[k]) || 0), 0));
    const taxable = sum('taxable_amount'), cgst = sum('cgst'), sgst = sum('sgst'), igst = sum('igst');
    const oldGold = r2(num('iOldGold'));
    const before = r2(taxable + cgst + sgst + igst - oldGold);
    const total = Math.round(before);
    return { lines, subtotal: r2(lines.reduce((a, l) => a + l._raw, 0)), discount, taxable, cgst, sgst, igst, oldGold, roundOff: r2(total - before), total };
  }

  function recalc() {
    const host = document.getElementById('totals'); if (!host) return;
    const c = calculateInvoice();
    host.innerHTML = `
      <div><span>Subtotal</span><span>${rs(c.subtotal)}</span></div>
      <div><span>Discount</span><span>− ${rs(c.discount)}</span></div>
      <div><span>Taxable value</span><span>${rs(c.taxable)}</span></div>
      <div><span>CGST</span><span>${rs(c.cgst)}</span></div>
      <div><span>SGST</span><span>${rs(c.sgst)}</span></div>
      <div><span>IGST</span><span>${rs(c.igst)}</span></div>
      <div><span>Old gold adjustment</span><span>− ${rs(c.oldGold)}</span></div>
      <div><span>Round off</span><span>${rs(c.roundOff)}</span></div>
      <div class="grand"><span>Total amount</span><span>${rs(c.total)}</span></div>`;
  }

  async function saveInvoice(editing) {
    const err = document.getElementById('formErr'); err.textContent = '';
    const c = calculateInvoice();
    const payload = {
      invoice_date: val('iDate'), payment_mode: val('iPay'), customer_id: val('iCustomer') || null,
      customer_name: val('iName'), customer_phone: val('iPhone'), customer_gstin: val('iGstin'),
      customer_pan: val('iPan').toUpperCase(), customer_address: val('iAddress'),
      customer_state: val('iState'), customer_state_code: val('iStateCode'), delivery_address: val('iDelivery'),
      amount_paid: num('iPaid'), discount: c.discount, old_gold_amount: c.oldGold, notes: val('iNotes'),
      items: c.lines.map(({ _raw, _taxable, ...l }) => l),
    };
    try {
      const saved = editing
        ? await api(`/api/invoices/${S.editId}`, { method: 'PUT', body: payload })
        : await api('/api/invoices', { method: 'POST', body: payload });
      flash(editing ? 'Invoice updated' : `Invoice ${saved.invoice_no} created`);
      S.invoice = saved; S.editId = saved.id; S.sub = 'edit';
      render();
      window.open(`/api/invoices/${saved.id}/pdf`, '_blank');
    } catch (e) {
      err.textContent = e.data?.issues?.join(' • ') || e.message;
      err.style.color = 'var(--danger)';
    }
  }

  /* --------------------------- vouchers ------------------------------ */
  async function viewVouchers() {
    if (S.sub === 'new' || S.sub === 'edit') return voucherForm();
    const from = val('vFrom') || S.filters.vFrom || monthStart();
    const to = val('vTo') || S.filters.vTo || today();
    const list = await api(`/api/vouchers?from=${from}&to=${to}`);
    shell(`
      ${setupBanner()}
      <div class="card">
        <div class="toolbar">
          <div class="field"><label>From</label><input type="date" id="vFrom" value="${from}" /></div>
          <div class="field"><label>To</label><input type="date" id="vTo" value="${to}" /></div>
          <button class="btn ghost" id="vFilter">Filter</button><div class="spacer"></div>
          <button class="btn gold" data-nav="vouchers" data-sub="new">＋ New receipt voucher</button>
        </div>
        ${list.length ? `<div class="table-wrap"><table><thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>Type</th><th class="num">Amount</th><th class="num">Tax</th><th class="num">Total</th><th>Actions</th></tr></thead><tbody>
          ${list.map((v) => `<tr><td class="mono">${esc(v.voucher_no)}</td><td>${fmtDate(v.voucher_date)}</td><td>${esc(v.customer_name)}</td><td><span class="badge info">${esc(v.receipt_type)}</span></td>
          <td class="num">${rs(v.amount)}</td><td class="num">${rs(Number(v.cgst) + Number(v.sgst) + Number(v.igst))}</td><td class="num"><b>${rs(v.total_amount)}</b></td>
          <td><div class="row-actions"><button class="btn sm ghost" data-pdf="${v.id}" data-kind="voucher">PDF</button><button class="btn sm ghost" data-edit="${v.id}">Edit</button>${['owner','admin'].includes(S.org?.role) ? `<button class="btn sm danger" data-del="${v.id}">Del</button>` : ''}</div></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">No receipt vouchers yet for this period.</p>'}
      </div>`, 'Receipt Vouchers');
    bindNavLinks();
    document.getElementById('vFilter').onclick = () => {
      S.filters.vFrom = val('vFrom'); S.filters.vTo = val('vTo');
      nav('vouchers', 'list');
    };
    root.querySelectorAll('[data-pdf]').forEach((b) => b.onclick = () => downloadPDF(b.dataset.kind, b.dataset.pdf));
    root.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => nav('vouchers', 'edit', b.dataset.edit));
    root.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
      if (!confirm('Delete this voucher?')) return;
      try { await api(`/api/vouchers/${b.dataset.del}`, { method: 'DELETE' }); flash('Voucher deleted'); nav('vouchers', 'list'); }
      catch (e) { flash(e.message, 'err'); }
    });
  }

  async function voucherForm() {
    const editing = S.sub === 'edit' && S.editId;
    let v = editing ? await api(`/api/vouchers/${S.editId}`) : {};
    shell(`
      ${setupBanner()}
      <div class="card">
        <h2>${editing ? `Edit voucher ${esc(v.voucher_no)}` : 'New receipt voucher'}</h2>
        <div class="grid g4">
          <div><label>Date *</label><input type="date" id="vDate" value="${v.voucher_date || today()}" /></div>
          <div><label>Receipt type</label><select id="vType"><option value="advance" ${v.receipt_type === 'advance' ? 'selected' : ''}>Advance (taxable)</option><option value="old_gold" ${v.receipt_type === 'old_gold' ? 'selected' : ''}>Old gold deposit (no GST)</option><option value="both" ${v.receipt_type === 'both' ? 'selected' : ''}>Both</option></select></div>
          <div><label>Customer (optional)</label><select id="vCustomer"><option value="">— Enter manually —</option>${S.customers.map((c) => `<option value="${c.id}" ${v.customer_id == c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
          <div><label>Payment mode</label><select id="vPay">${['Cash','UPI','Bank Transfer','Cheque','Card'].map((x) => `<option ${String(v.payment_mode || 'Cash') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
          <div style="grid-column:span 2"><label>Customer name *</label><input id="vName" value="${esc(v.customer_name || '')}" /></div>
          <div><label>State code</label><input id="vStateCode" value="${esc(v.customer_state_code || '')}" placeholder="06" /></div>
          <div><label>Phone</label><input id="vPhone" value="${esc(v.customer_phone || '')}" /></div>
        </div>
      </div>
      <div class="card">
        <h3>Advance amount (GST applies)</h3>
        <div class="grid g3">
          <div><label>Advance received (₹)</label><input type="number" step="0.01" id="vAmount" value="${v.amount || 0}" oninput="void 0" /></div>
          <div><label>GST rate %</label><input type="number" step="0.01" id="vRate" value="${v.tax_rate || S.settings?.default_gst_rate || 3}" /></div>
          <div><label>State / place of supply</label><input id="vState" value="${esc(v.customer_state || '')}" /></div>
        </div>
        <h3>Old gold deposited (no GST)</h3>
        <div class="grid g3">
          <div><label>Weight (g)</label><input type="number" step="0.001" id="vGoldWt" value="${v.old_gold_weight || 0}" /></div>
          <div><label>Purity</label><input id="vGoldPurity" value="${esc(v.old_gold_purity || '22K')}" /></div>
          <div><label>Rate / gram (₹)</label><input type="number" step="0.01" id="vGoldRate" value="${v.old_gold_rate || ''}" /></div>
        </div>
        <div class="grid g2" style="margin-top:12px"><div><label>Notes (internal)</label><input id="vNotes" value="${esc(v.notes || '')}" /></div>
          <div><label>Preview total</label><div id="vPreview" class="preview-box"></div></div></div>
        <div style="margin-top:16px;display:flex;gap:10px">
          <button class="btn gold" id="saveVoucher">${editing ? 'Save changes' : 'Create voucher'}</button>
          <button class="btn ghost" data-nav="vouchers" data-sub="list">Cancel</button>
          <span id="vErr" class="muted small"></span>
        </div>
      </div>`, editing ? `Editing: ${esc(v.voucher_no)}` : 'New receipt voucher');
    bindNavLinks();
    const preview = () => {
      const amount = num('vAmount'), rate = num('vRate');
      const tax = r2((amount * rate) / 100);
      const gold = r2(num('vGoldWt') * num('vGoldRate'));
      document.getElementById('vPreview').textContent = `Advance ${rs(amount)} + GST ${rs(tax)} + Old gold ${rs(gold)} = ${rs(r2(amount + tax + gold))}`;
    };
    ['vAmount','vRate','vGoldWt','vGoldRate'].forEach((id) => document.getElementById(id).addEventListener('input', preview));
    document.getElementById('vCustomer').onchange = (e) => {
      const c = S.customers.find((x) => x.id == e.target.value); if (!c) return;
      document.getElementById('vName').value = c.name || '';
      document.getElementById('vPhone').value = c.phone || '';
      document.getElementById('vState').value = c.state || '';
      document.getElementById('vStateCode').value = c.state_code || '';
    };
    document.getElementById('saveVoucher').onclick = async () => {
      const err = document.getElementById('vErr'); err.textContent = '';
      const payload = {
        voucher_date: val('vDate'), receipt_type: val('vType'), customer_id: val('vCustomer') || null,
        customer_name: val('vName'), customer_phone: val('vPhone'), customer_state: val('vState'), customer_state_code: val('vStateCode'),
        payment_mode: val('vPay'), amount: num('vAmount'), tax_rate: num('vRate'),
        old_gold_weight: num('vGoldWt'), old_gold_purity: val('vGoldPurity'), old_gold_rate: num('vGoldRate'), notes: val('vNotes'),
      };
      try {
        const saved = editing
          ? await api(`/api/vouchers/${S.editId}`, { method: 'PUT', body: payload })
          : await api('/api/vouchers', { method: 'POST', body: payload });
        flash(editing ? 'Voucher updated' : `Voucher ${saved.voucher_no} created`);
        nav('vouchers', 'edit', saved.id);
        window.open(`/api/vouchers/${saved.id}/pdf`, '_blank');
      } catch (e) { err.textContent = e.message; err.style.color = 'var(--danger)'; }
    };
    preview();
  }

  /* --------------------------- customers ----------------------------- */
  async function viewCustomers() {
    shell(`
      ${setupBanner()}
      <div class="card"><h2>Add customer</h2>
        <div class="grid g4">
          <div><label>Name *</label><input id="cName" /></div><div><label>Phone</label><input id="cPhone" /></div>
          <div><label>GSTIN</label><input id="cGstin" /></div><div><label>PAN</label><input id="cPan" maxlength="10" /></div>
          <div style="grid-column:span 2"><label>Address</label><input id="cAddress" /></div>
          <div><label>State</label><input id="cState" /></div><div><label>State code</label><input id="cStateCode" placeholder="06" /></div>
        </div>
        <div style="margin-top:12px"><button class="btn gold" id="addCustomer">＋ Save customer</button> <span id="cErr" class="small" style="color:var(--danger)"></span></div>
      </div>
      <div class="card"><h2>Customers (${S.customers.length})</h2>
        ${S.customers.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>GSTIN</th><th>State</th><th>Address</th><th></th></tr></thead><tbody>
        ${S.customers.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.phone || '-')}</td><td class="mono">${esc(c.gstin || '-')}</td><td>${esc(c.state || '-')} ${esc(c.state_code ? `(${c.state_code})` : '')}</td><td>${esc(c.address || '-')}</td>
          <td><div class="row-actions"><button class="btn sm ghost" data-cedit="${c.id}">Edit</button>${['owner','admin'].includes(S.org?.role) ? `<button class="btn sm danger" data-cdel="${c.id}">Del</button>` : ''}</div></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">No customers saved yet.</p>'}
      </div>`, 'Customers');
    document.getElementById('addCustomer').onclick = async () => {
      const err = document.getElementById('cErr'); err.textContent = '';
      if (!val('cName')) return err.textContent = 'Name is required';
      try {
        await api('/api/customers', { method: 'POST', body: {
          name: val('cName'), phone: val('cPhone'), gstin: val('cGstin').toUpperCase(), pan: val('cPan').toUpperCase(),
          address: val('cAddress'), state: val('cState'), state_code: val('cStateCode'),
        } });
        flash('Customer saved'); await loadMaster(); nav('customers');
      } catch (e) { err.textContent = e.message; }
    };
    root.querySelectorAll('[data-cedit]').forEach((b) => b.onclick = async () => {
      const c = S.customers.find((x) => x.id == b.dataset.cedit); if (!c) return;
      const name = prompt('Customer name', c.name); if (!name) return;
      try {
        await api(`/api/customers/${c.id}`, { method: 'PUT', body: { ...c, name } });
        flash('Customer updated'); await loadMaster(); nav('customers');
      } catch (e) { flash(e.message, 'err'); }
    });
    root.querySelectorAll('[data-cdel]').forEach((b) => b.onclick = async () => {
      if (!confirm('Delete this customer?')) return;
      await api(`/api/customers/${b.dataset.cdel}`, { method: 'DELETE' });
      flash('Customer deleted'); await loadMaster(); nav('customers');
    });
  }

  /* --------------------------- items & rates ------------------------- */
  function rateOf(metal, purity) {
    const r = S.rates.find((x) => x.metal === metal && x.purity === purity);
    return Number(r?.rate_per_gram || 0);
  }

  function renderRateTable(baseGold, baseSilver) {
    const gold = [
      ['24K', 1], ['22K', 22 / 24], ['18K', 18 / 24], ['14K', 14 / 24], ['9K', 9 / 24],
    ];
    const silver = [
      ['999', 1], ['925', 0.925], ['80%', 0.8], ['70%', 0.7], ['50%', 0.5],
    ];
    const row = (metal, purity, ratio, base) => `<tr><td>${metal}</td><td>${purity}</td><td class="num">${rs(base * ratio)}</td></tr>`;
    return `
      <div class="grid g2" style="margin-top:16px">
        <div><h3 style="margin-top:0">Gold</h3><div class="table-wrap"><table><thead><tr><th>Metal</th><th>Purity</th><th class="num">₹/g</th></tr></thead><tbody>${gold.map(([p, r]) => row('Gold', p, r, baseGold)).join('')}</tbody></table></div></div>
        <div><h3 style="margin-top:0">Silver</h3><div class="table-wrap"><table><thead><tr><th>Metal</th><th>Purity</th><th class="num">₹/g</th></tr></thead><tbody>${silver.map(([p, r]) => row('Silver', p, r, baseSilver)).join('')}</tbody></table></div></div>
      </div>`;
  }

  async function viewItems() {
    const canEdit = ['owner','admin'].includes(S.org?.role);
    const reminders = S.reminders || { reminders: [], slots: S.rateSlots || [] };
    const baseGold = rateOf('Gold', '24K');
    const baseSilver = rateOf('Silver', '999');
    const due = (reminders.reminders || []).filter((r) => r.due);

    shell(`
      ${setupBanner()}
      ${rateReminderBanner()}
      <div class="card">
        <h2>Owner rate portal</h2>
        <p class="muted small">Set base rates once. Billerboard auto-converts gold 24K/22K/18K/14K/9K and silver 999/925/80%/70%/50%. MOJERAZZ reads the same read-only feed.</p>
        <div class="grid g3">
          <div><label>Base gold 24K (₹/g)</label><input type="number" step="0.01" id="baseGold24k" value="${baseGold}" ${canEdit ? '' : 'disabled'}></div>
          <div><label>Base silver 999 (₹/g)</label><input type="number" step="0.01" id="baseSilver999" value="${baseSilver}" ${canEdit ? '' : 'disabled'}></div>
          <div><label>Public rate feed (read-only)</label><input readonly id="rateFeedPath" value="/api/public/rates/${esc(S.org?.slug || 'store')}" onclick="this.select()"></div>
        </div>
        <div style="margin-top:14px" class="row-actions">
          ${canEdit ? '<button class="btn gold" id="saveBaseRates">💾 Save base rates</button>' : '<span class="muted small">Only owner/admin can edit rates.</span>'}
          <button class="btn ghost" id="copyRateFeed">Copy feed URL</button>
          <button class="btn ghost" id="exportRatesJson">Export rates.json for website</button>
        </div>
        <p class="muted small" style="margin-top:10px">This feed contains only metal rates. No customer data, no product prices, no write access.</p>
        <div id="rateCalcWrap">${renderRateTable(baseGold, baseSilver)}</div>
      </div>

      <div class="card">
        <h2>Rate reminders (IST)</h2>
        <p class="muted small">Three checks each day: beginning 10:30, afternoon 14:30, closing 19:30. Snooze hides the reminder on this portal until the snooze expires.</p>
        ${'Notification' in window && Notification.permission === 'default' ? '<button class="btn sm ghost" id="enableNotifications" style="margin-bottom:12px">Enable desktop alerts</button>' : ''}
        <div class="table-wrap"><table><thead><tr><th>Slot</th><th>Time</th><th>Status</th><th>Note</th><th></th></tr></thead><tbody>
          ${(reminders.reminders || []).map((r) => `<tr>
            <td>${esc(r.label)}</td><td class="mono">${esc(r.time)} IST</td>
            <td><b>${esc(r.status)}</b>${r.snoozed_until ? `<div class="muted small">until ${new Date(r.snoozed_until).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}</div>` : ''}</td>
            <td class="muted small">${esc(r.note || '')}</td>
            <td class="row-actions">${canEdit ? `
              <button class="btn sm" data-rem-action="snooze" data-rem-slot="${esc(r.id)}" data-minutes="30">Snooze 30m</button>
              <button class="btn sm" data-rem-action="snooze" data-rem-slot="${esc(r.id)}" data-minutes="60">Snooze 1h</button>
              <button class="btn sm ghost" data-rem-action="nochange" data-rem-slot="${esc(r.id)}">No change</button>` : ''}</td>
          </tr>`).join('')}
        </tbody></table></div>
        ${due.length ? `<div class="alert warn" style="margin-top:12px"><b>${due.length} reminder${due.length > 1 ? 's' : ''} due now.</b> Update rates or mark no change.</div>` : '<p class="muted small" style="margin-top:12px">No reminder due right now.</p>'}
      </div>

      <div class="card"><h2>Catalogue (${S.items.length} items)</h2>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Metal</th><th>Purity</th><th>HSN</th><th>Default making</th><th>GST %</th><th></th></tr></thead><tbody>
        ${S.items.map((it) => `<tr><td>${esc(it.name)}</td><td>${esc(it.metal)}</td><td>${esc(it.purity)}</td><td class="mono">${esc(it.hsn)}</td><td>${rs(it.making_charge)} ${it.making_charge_type === 'percent' ? '%' : ''}</td><td>${it.gst_rate}%</td>
          <td>${canEdit ? `<button class="btn sm danger" data-idel="${it.id}">Remove</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>
        <h3>Add an item</h3>
        <div class="grid g4">
          <div><label>Name</label><input id="nItemName" /></div><div><label>Metal</label><select id="nItemMetal"><option>Gold</option><option>Silver</option><option>Platinum</option><option>Diamond</option><option>Other</option></select></div>
          <div><label>Purity</label><input id="nItemPurity" value="22K" /></div><div><label>HSN</label><input id="nItemHsn" value="7113" /></div>
          <div><label>Making charge (₹)</label><input type="number" id="nItemMaking" value="0" /></div>
          <div><label>Making type</label><select id="nItemMakingType"><option value="fixed">₹ fixed</option><option value="percent">% of metal</option></select></div>
          <div><label>GST %</label><input type="number" id="nItemGst" value="3" step="0.01" /></div>
        </div>
        <div style="margin-top:12px"><button class="btn gold" id="addItem">＋ Add item</button> <span id="iErr" class="small" style="color:var(--danger)"></span></div>
      </div>`, 'Items & Rates');

    const recalc = () => {
      const g = Number(val('baseGold24k')) || 0;
      const s = Number(val('baseSilver999')) || 0;
      const wrap = document.getElementById('rateCalcWrap');
      if (wrap) wrap.innerHTML = renderRateTable(g, s);
    };
    document.getElementById('baseGold24k')?.addEventListener('input', recalc);
    document.getElementById('baseSilver999')?.addEventListener('input', recalc);

    document.getElementById('copyRateFeed')?.addEventListener('click', async () => {
      const path = `/api/public/rates/${S.org?.slug || ''}`;
      const url = location.origin + path;
      try { await navigator.clipboard.writeText(url); flash('Rate feed URL copied'); }
      catch { prompt('Copy this feed URL:', url); }
    });

    document.getElementById('exportRatesJson')?.addEventListener('click', async () => {
      try {
        const data = await api(`/api/public/rates/${S.org?.slug || ''}`);
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'rates.json';
        a.click();
        URL.revokeObjectURL(a.href);
        flash('rates.json exported — copy it to the MOJERAZZ website folder');
      } catch (e) { flash(e.message, 'err'); }
    });

    document.getElementById('enableNotifications')?.addEventListener('click', async () => {
      const permission = await Notification.requestPermission();
      flash(permission === 'granted' ? 'Desktop alerts enabled' : 'Desktop alerts not enabled');
      nav('items');
    });

    root.querySelectorAll('[data-rem-action]').forEach((b) => b.onclick = () => handleReminderAction(b));

    if (canEdit) {
      document.getElementById('saveBaseRates').onclick = async () => {
        try {
          const result = await api('/api/rates', { method: 'PUT', body: { gold24k: num('baseGold24k'), silver999: num('baseSilver999') } });
          const synced = result?.sync?.ok;
          flash(synced
            ? 'Base rates saved, purities recalculated and website rates.json synced'
            : 'Base rates saved and purities recalculated — website rates.json was not synced');
          await loadMaster(); nav('items');
        } catch (e) { flash(e.message, 'err'); }
      };
    }
    document.getElementById('addItem').onclick = async () => {
      const err = document.getElementById('iErr'); err.textContent = '';
      if (!val('nItemName')) return err.textContent = 'Item name is required';
      try {
        await api('/api/items', { method: 'POST', body: {
          name: val('nItemName'), metal: val('nItemMetal'), purity: val('nItemPurity'), hsn: val('nItemHsn'),
          making_charge: num('nItemMaking'), making_charge_type: val('nItemMakingType'), gst_rate: num('nItemGst'),
        } });
        flash('Item added'); await loadMaster(); nav('items');
      } catch (e) { err.textContent = e.message; }
    };
    root.querySelectorAll('[data-idel]').forEach((b) => b.onclick = async () => {
      if (!confirm('Remove this item from the catalogue?')) return;
      await api(`/api/items/${b.dataset.idel}`, { method: 'DELETE' });
      flash('Item removed'); await loadMaster(); nav('items');
    });
  }

  /* --------------------------- settings ------------------------------ */
  async function viewSettings() {
    const s = S.settings || {};
    const fields = [
      ['shop_name', 'Shop name'], ['shop_address', 'Address'], ['shop_city', 'City'], ['shop_state', 'State'],
      ['shop_state_code', 'State code (e.g. 06)'], ['shop_pincode', 'PIN code'], ['shop_phone', 'Phone'], ['shop_email', 'Email'],
      ['shop_gstin', 'GSTIN'], ['shop_pan', 'PAN (stored, not printed)'], ['invoice_prefix', 'Invoice prefix'],
      ['bank_name', 'Bank name'], ['bank_account', 'Bank account'], ['bank_ifsc', 'IFSC'], ['upi_id', 'UPI ID'],
      ['signatory_name', 'Authorised signatory'], ['signatory_designation', 'Designation'],
    ];
    shell(`
      ${setupBanner()}
      <div class="card"><h2>Store details</h2>
        <div class="grid g3">
          ${fields.map(([k, label]) => `<div><label>${label}</label><input id="s_${k}" value="${esc(s[k] || '')}" /></div>`).join('')}
          <div style="grid-column:1/-1"><label>Terms / closing message (printed on invoice)</label><input id="s_terms" value="${esc(s.terms || 'Thank you for your visit and Have a nice day.')}" /></div>
          <div><label>Default GST %</label><input type="number" step="0.01" id="s_default_gst_rate" value="${s.default_gst_rate || 3}" /></div>
          <div class="check"><input type="checkbox" id="s_enforce" ${s.enforce_delivery_address ? 'checked' : ''} /><label for="s_enforce">Strict Rule 46(e) delivery address (ask your CA)</label></div>
        </div>
        <div style="margin-top:16px"><button class="btn gold" id="saveSettings">💾 Save store details</button> <span id="sErr" class="small" style="color:var(--danger)"></span></div>
      </div>
      <div class="card"><h2>Your account & access</h2>
        <p class="muted">Signed in as <b>${esc(S.user?.email || '')}</b> · role <b>${esc(S.org?.role || '')}</b>.
        ${S.org?.role === 'owner' ? 'Share your signup email with staff after giving them their own login (staff signup will join this store in the next release; for now create their account and ask the administrator to add them).' : ''}</p>
        <p class="small muted">Owner and admin can edit settings, delete records and manage the catalogue. Staff can create invoices and vouchers but cannot delete.</p>
      </div>`, 'Store Settings');
    document.getElementById('saveSettings').onclick = async () => {
      const err = document.getElementById('sErr'); err.textContent = '';
      const payload = {};
      fields.forEach(([k]) => payload[k] = val(`s_${k}`));
      payload.terms = val('s_terms');
      payload.default_gst_rate = num('s_default_gst_rate');
      payload.enforce_delivery_address = chk('s_enforce');
      try {
        const updated = await api('/api/store', { method: 'PUT', body: payload });
        S.settings = updated; flash('Store details saved'); nav('settings');
      } catch (e) { err.textContent = e.message; }
    };
  }

  /* --------------------------- reports ------------------------------- */
  async function viewReports() {
    const from = val('rFrom') || S.filters.rFrom || monthStart();
    const to = val('rTo') || S.filters.rTo || today();
    const data = await api(`/api/reports?from=${from}&to=${to}`);
    const sum = data.summary || {};
    shell(`
      <div class="card"><div class="toolbar">
        <div class="field"><label>From</label><input type="date" id="rFrom" value="${from}" /></div>
        <div class="field"><label>To</label><input type="date" id="rTo" value="${to}" /></div>
        <button class="btn ghost" id="rFilter">Refresh</button><div class="spacer"></div>
        <a class="btn" href="/api/export/report-pdf?from=${from}&to=${to}">↓ Report PDF</a>
        <a class="btn" href="/api/export/excel?from=${from}&to=${to}">↓ Excel</a>
        <a class="btn" href="/api/export/json?from=${from}&to=${to}">↓ GST JSON</a>
      </div></div>
      <div class="grid g4" style="margin-bottom:18px">
        <div class="stat"><div class="label">Invoices</div><div class="value">${sum.count || 0}</div></div>
        <div class="stat"><div class="label">Taxable value</div><div class="value">${rs(sum.taxable)}</div></div>
        <div class="stat gold"><div class="label">Total GST</div><div class="value">${rs(Number(sum.cgst) + Number(sum.sgst) + Number(sum.igst))}</div></div>
        <div class="stat"><div class="label">Invoice total</div><div class="value">${rs(sum.total)}</div></div>
      </div>
      <div class="card"><h2>Invoices in period</h2>
        ${data.invoices.length ? `<div class="table-wrap"><table><thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>GSTIN</th><th class="num">Taxable</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total</th></tr></thead><tbody>
        ${data.invoices.map((v) => `<tr><td class="mono">${esc(v.invoice_no)}</td><td>${fmtDate(v.invoice_date)}</td><td>${esc(v.customer_name)}</td><td class="mono">${esc(v.customer_gstin || '-')}</td>
          <td class="num">${rs(v.taxable_value)}</td><td class="num">${rs(v.cgst)}</td><td class="num">${rs(v.sgst)}</td><td class="num">${rs(v.igst)}</td><td class="num"><b>${rs(v.total_amount)}</b></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">No invoices in this period.</p>'}
      </div>`, 'GST Reports');
    document.getElementById('rFilter').onclick = () => {
      S.filters.rFrom = val('rFrom'); S.filters.rTo = val('rTo');
      nav('reports');
    };
  }

  /* --------------------------- render --------------------------------- */
  async function render() {
    if (!S.user) return renderAuth();
    root.innerHTML = '<div class="loading">Loading…</div>';
    try {
      switch (S.view) {
        case 'invoices': await viewInvoices(); break;
        case 'vouchers': await viewVouchers(); break;
        case 'customers': await viewCustomers(); break;
        case 'items': await viewItems(); break;
        case 'settings': await viewSettings(); break;
        case 'reports': await viewReports(); break;
        default: await viewDashboard();
      }
    } catch (e) {
      if (e.status === 401) { S.user = null; return renderAuth(); }
      root.innerHTML = `<div class="content"><div class="alert err">${esc(e.message)}</div><button class="btn" onclick="location.reload()">Retry</button></div>`;
    }
  }

  (async function start() {
    try {
      try {
        const health = await fetch('/api/health').then((r) => r.json());
        S.emailEnabled = !!health.email;
      } catch { /* password reset link stays hidden */ }
      const resetToken = new URLSearchParams(location.search).get('reset');
      if (resetToken) {
        S.resetToken = resetToken;
        S.authMode = 'reset';
        return renderAuth();
      }
      const loggedIn = await bootstrap();
      if (!loggedIn) renderAuth();
      else await render();
    } catch (e) {
      if (e.status === 401) renderAuth();
      else root.innerHTML = `<div class="loading">Unable to start: ${esc(e.message)}</div>`;
    }
  })();
})();

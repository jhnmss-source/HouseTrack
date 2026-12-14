// js/layout.js: shared sidebar, mobile menu, and small helpers used by every app page.
// Each page has <aside class="sidebar" data-page="units"></aside> and loads this file before its own script.
(function () {
  const ICONS = {
    house: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
    home: '<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>',
    building: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/>',
    people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
    card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6 15h4"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  };
  const icon = (name) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

  const NAV = [
    { page: 'dashboard', href: 'dashboard.html', label: 'Dashboard', icon: 'home', staff: true },
    { page: 'units', href: 'units.html', label: 'Units and Properties', icon: 'building', staff: true },
    { page: 'tenants', href: 'tenants.html', label: 'Tenants and Contracts', icon: 'people', staff: true },
    { page: 'receipts', href: 'receipts.html', label: 'Payments', icon: 'card', staff: true },
    { page: 'payments', href: 'payments.html', label: 'My Payments', icon: 'card', staff: false, tenant: true },
    { page: 'repairs', href: 'repairs.html', label: 'Repair Requests', icon: 'wrench', staff: false },
    { page: 'reports', href: 'reports.html', label: 'Reports', icon: 'chart', staff: true },
  ];

  // ---------- small helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const peso = (n, decimals = 2) => '₱' + Number(n || 0).toLocaleString('en-PH', {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  });

  // Date-only strings (YYYY-MM-DD) are read as local dates so they never shift a day
  function toDate(s) {
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? new Date(+m[1], m[2] - 1, +m[3]) : new Date(s);
  }
  const fmtDate = (s) => {
    const d = toDate(s);
    return d && !isNaN(d) ? d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  };
  const todayManila = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

  const debounce = (fn, ms = 250) => {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  };

  function skeleton(tbody, cols, rows = 4) {
    const widths = [70, 55, 85, 45, 60, 40, 50, 65];
    tbody.innerHTML = Array.from({ length: rows }, () =>
      `<tr class="skeleton-row">${Array.from({ length: cols }, (_, i) =>
        `<td><span class="skeleton" style="width:${widths[(i + rows) % widths.length]}%"></span></td>`).join('')}</tr>`
    ).join('');
  }
  const emptyRow = (cols, text) => `<tr><td colspan="${cols}" class="empty">${esc(text)}</td></tr>`;

  // Animates a number from 0 to its value
  function countUp(el, to, format = (n) => Math.round(n).toLocaleString('en-PH')) {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !to) { el.textContent = format(to || 0); return; }
    const start = performance.now(), dur = 900;
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      el.textContent = format(to * (1 - Math.pow(1 - t, 3)));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---------- toast ----------
  function toast(message, type = '') {
    document.querySelectorAll('.toast').forEach((t) => t.remove());
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.setAttribute('role', 'status');
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => { el.classList.add('hide'); setTimeout(() => el.remove(), 300); }, 2600);
  }

  // ---------- fetch wrapper ----------
  // quiet: return { error } instead of redirecting on 401/403 (for optional data)
  async function api(url, options = {}, { quiet = false } = {}) {
    let res;
    try {
      res = await fetch(url, options);
    } catch (err) {
      if (!quiet) toast('Unable to connect to the server.', 'error');
      throw err;
    }
    if (res.redirected && /login\.html|session-ended/.test(res.url)) {
      location.href = res.url;
      throw new Error('redirected');
    }
    const isGet = !options.method || options.method === 'GET';
    if (res.status === 401 && !quiet) { location.href = '/session-ended.html'; throw new Error('401'); }
    if (res.status === 403 && !quiet && isGet) { location.href = '/403.html'; throw new Error('403'); }

    let data;
    try { data = await res.json(); } catch { data = {}; }
    if (!res.ok && data && !Array.isArray(data) && !data.error) {
      data.error = data.message || 'Something went wrong. Please try again.';
    }
    return data;
  }

  // ---------- modal (replaces confirm() and prompt()) ----------
  function modal({ title, message = '', confirmText = 'OK', cancelText = 'Cancel', danger = false, input = null }) {
    return new Promise((resolve) => {
      const lastFocus = document.activeElement;
      const wrap = document.createElement('div');
      wrap.className = 'modal-backdrop';
      wrap.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
          <h3 id="modalTitle">${esc(title)}</h3>
          ${message ? `<p>${esc(message)}</p>` : ''}
          ${input ? `<label>${esc(input.label)}<input id="modalInput" type="${input.type || 'text'}" value="${esc(input.value || '')}" ${input.min ? `min="${esc(input.min)}"` : ''}></label>
                     <p class="form-msg" id="modalMsg"></p>` : ''}
          <div class="modal-actions">
            <button class="btn btn-outline" data-act="cancel">${esc(cancelText)}</button>
            <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(confirmText)}</button>
          </div>
        </div>`;
      document.body.appendChild(wrap);
      const field = wrap.querySelector('#modalInput');
      (field || wrap.querySelector('[data-act="ok"]')).focus();

      const close = (value) => {
        wrap.classList.add('closing');
        document.removeEventListener('keydown', onKey);
        setTimeout(() => { wrap.remove(); if (lastFocus) lastFocus.focus(); }, 180);
        resolve(value);
      };
      const ok = () => {
        if (!input) return close(true);
        if (!field.value) { wrap.querySelector('#modalMsg').textContent = 'Please fill this in.'; field.focus(); return; }
        close(field.value);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') close(input ? null : false);
        if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') ok();
      };
      document.addEventListener('keydown', onKey);
      wrap.addEventListener('click', (e) => {
        if (e.target === wrap || e.target.dataset.act === 'cancel') close(input ? null : false);
        if (e.target.dataset.act === 'ok') ok();
      });
    });
  }
  const confirmBox = (opts) => modal(opts);
  const promptBox = (opts) => modal({ ...opts, input: opts.input || { label: 'Value' } });

  // ---------- sidebar ----------
  const sidebar = document.querySelector('.sidebar[data-page]');
  let session = Promise.resolve(null);

  if (sidebar) {
    const current = sidebar.dataset.page;
    sidebar.id = 'sidebar';
    sidebar.innerHTML = `
      <div class="brand">
        <span class="app-icon">${icon('house')}</span>
        <div><h2>HouseTrack</h2><span class="role" id="roleLabel"></span></div>
      </div>
      <nav aria-label="Main">
        ${NAV.map((n) => `<a href="${n.href}" data-staff="${n.staff}" data-tenant="${n.tenant || false}" class="${n.page === current ? 'active' : ''}"
            ${n.page === current ? 'aria-current="page"' : ''}>${icon(n.icon)}<span>${n.label}</span></a>`).join('')}
      </nav>
      <div class="user">
        <span class="avatar" id="avatar"></span>
        <span class="user-name" id="userName"></span>
        <button id="logoutButton" class="logout">Log out</button>
      </div>`;

    const active = NAV.find((n) => n.page === current);
    sidebar.insertAdjacentHTML('beforebegin', `
      <header class="topbar">
        <button class="menu-btn" aria-label="Open menu" aria-controls="sidebar" aria-expanded="false">${icon('menu')}</button>
        <strong>${active ? active.label : 'HouseTrack'}</strong>
      </header>
      <div class="scrim"></div>`);

    const menuBtn = document.querySelector('.topbar .menu-btn');
    const setOpen = (open) => {
      document.body.classList.toggle('nav-open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
    };
    menuBtn.addEventListener('click', () => setOpen(!document.body.classList.contains('nav-open')));
    document.querySelector('.scrim').addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });

    document.getElementById('logoutButton').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const res = await fetch('/auth/logout', { method: 'POST' });
        if (res.ok) { location.href = '/login.html'; return; }
        toast('Could not log out. Please try again.', 'error');
      } catch {
        toast('Unable to connect to the server.', 'error');
      }
      e.target.disabled = false;
    });

    // Who is logged in (role decides which links show)
    const nav = sidebar.querySelector('nav');
    session = api('/api/repairs/options').then((o) => {
      const staff = o.role !== 'Tenant';
      document.body.classList.add(staff ? 'is-staff' : 'is-tenant');
      document.getElementById('roleLabel').textContent = o.role || '';
      document.getElementById('userName').textContent = o.name || '';
      document.getElementById('avatar').textContent = String(o.name || '?')
        .split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
      if (!staff) nav.querySelectorAll('a[data-staff="true"]').forEach((a) => a.remove());
      if (staff) nav.querySelectorAll('a[data-tenant="true"]').forEach((a) => a.remove());
      nav.classList.add('ready');
      return o;
    }).catch((err) => {
      nav.classList.add('ready');
      throw err;
    });
    session.catch(() => {});
  }

  window.HT = {
    esc, peso, fmtDate, toDate, todayManila, debounce, skeleton, emptyRow, countUp,
    toast, api, confirm: confirmBox, prompt: promptBox, icon, session,
  };
})();

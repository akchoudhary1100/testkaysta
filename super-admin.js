/* ==========================================================================
   KAYSTA.com — Platform Super Admin Panel (`/super-admin`)
   ========================================================================== */
(function () {
  'use strict';

  const root = document.getElementById('adminRoot');
  const hdr = document.getElementById('adminHeaderNav');
  const TAB_FLAG = 'kaysta_sa_tab';
  let heartbeatTimer = null;

  const state = {
    admin: null, tab: 'overview', filterStatus: '', searchQ: '',
    bkQ: '', bkProperty: '', bkStatus: '', bkDate: '',
    selectedBooking: null, unreadCount: 0,
  };
  const ALL_BK_STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];

  function stopHeartbeat() {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(async () => {
      if (!state.admin) return stopHeartbeat();
      try {
        const res = await fetch('/api/admin/heartbeat', { method: 'POST', credentials: 'same-origin' });
        if (res.status === 401) {
          forceLogoutToLogin('Your Super Admin session expired. Please sign in again.');
        }
      } catch {}
    }, 30_000);
  }

  function beaconLogout() {
    try { sessionStorage.removeItem(TAB_FLAG); } catch {}
    stopHeartbeat();
    if (state.admin) {
      state.admin = null;
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/admin/logout', new Blob([], { type: 'application/json' }));
      } else {
        fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(() => {});
      }
    }
  }

  async function forceLogoutToLogin(message = '') {
    stopHeartbeat();
    try { sessionStorage.removeItem(TAB_FLAG); } catch {}
    state.admin = null;
    try { await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' }); } catch {}
    renderLogin(message);
  }

  // Trigger automatic logout on tab close, window close, Back button leaving /super-admin, or external navigation
  window.addEventListener('pagehide', () => { beaconLogout(); });
  // Defeat bfcache history restoration on Back/Forward buttons
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      forceLogoutToLogin('Please sign in again to access the Super Admin Panel.');
    }
  });

  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtMoney = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

  function toast(msg) {
    const el = document.getElementById('adminToast');
    el.innerHTML = `<div class="p-toast">${esc(msg)}</div>`;
    setTimeout(() => { if (el.firstChild) el.innerHTML = ''; }, 3200);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
      body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== '/api/auth/login') {
      forceLogoutToLogin('Session expired or unauthorized. Please sign in again.');
      throw new Error(data.error || 'Unauthorized');
    }
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  function renderHeader() {
    if (!state.admin) {
      hdr.innerHTML = `<a href="/" class="btn btn-ghost-light btn-sm">Back to KAYSTA.com</a>`;
      return;
    }
    hdr.innerHTML = `
      <a href="/" class="btn btn-ghost-light btn-sm">Storefront</a>
      <a href="/api/admin/backup" download class="btn btn-ghost-light btn-sm">Export DB Backup</a>
      <button class="btn btn-white btn-sm" id="admLogout">Logout</button>
    `;
    document.getElementById('admLogout').onclick = async () => {
      await forceLogoutToLogin('Signed out securely.');
    };
  }

  function renderLogin(noticeMsg = '') {
    stopHeartbeat();
    renderHeader();
    root.innerHTML = `
      <div class="p-container-sm">
        <div class="card">
          <h1 class="card-title">Super Admin Sign In</h1>
          <p class="card-subtitle">Authorized KAYSTA.com platform administrators only. Sessions end automatically when you close this tab or leave the panel.</p>
          <div id="admErr">${noticeMsg ? `<div class="alert alert-info">${esc(noticeMsg)}</div>` : ''}</div>
          <form id="admLoginForm" autocomplete="off">
            <div class="form-group"><label>Admin Email</label><input class="form-control" type="email" id="admEmail" required autocomplete="off" placeholder="admin@kaysta.com" /></div>
            <div class="form-group"><label>Password</label><input class="form-control" type="password" id="admPw" required autocomplete="new-password" placeholder="••••••••••" /></div>
            <button class="btn btn-primary btn-full btn-lg" type="submit">Sign in to Super Admin</button>
          </form>
        </div>
      </div>
    `;
    document.getElementById('admLoginForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const resp = await api('/api/auth/login', {
          method: 'POST',
          body: { identifier: document.getElementById('admEmail').value.trim(), password: document.getElementById('admPw').value, portal: 'super-admin' },
        });
        state.admin = resp.user;
        try { sessionStorage.setItem(TAB_FLAG, '1'); } catch {}
        startHeartbeat();
        renderShell();
      } catch (err) {
        document.getElementById('admErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
      }
    };
  }

  async function renderShell() {
    renderHeader();
    const tabs = [
      ['overview', 'Dashboard Overview'],
      ['properties', 'Property Management'],
      ['owners', 'Hotel Owners'],
      ['bookings', 'Hotel Bookings'],
      ['cancelled', 'Cancelled Bookings'],
      ['enquiries', 'Contact Us Enquiries'],
      ['emails', 'All Email Addresses'],
      ['subscribers', 'Email Subscribers'],
      ['settings', 'Pricing & Commission'],
      ['audit', 'Audit Logs'],
    ];

    let notifRes = { notifications: [], unreadCount: 0 };
    try { notifRes = await api('/api/admin/notifications'); } catch {}
    state.unreadCount = notifRes.unreadCount || 0;
    let ovStats = null;
    try { ovStats = (await api('/api/admin/overview')).stats; } catch {}
    const unreadEnq = ovStats?.unreadEnquiries || 0;

    let content = '';
    if (state.tab === 'overview') {
      const stats = ovStats || (await api('/api/admin/overview')).stats;
      content = `
        <h1 style="font-size:26px;font-weight:800;margin-bottom:16px;">Platform Overview</h1>
        <div class="kpi-grid">
          <div class="kpi-card"><small>Total Properties</small><strong>${stats.totalProperties}</strong></div>
          <div class="kpi-card"><small>Total Registered Hotel Owners</small><strong>${stats.totalOwners}</strong></div>
          <div class="kpi-card"><small>Active / Live</small><strong style="color:var(--p-green);">${stats.activeProperties}</strong></div>
          <div class="kpi-card"><small>Pending Approvals</small><strong style="color:var(--p-amber);">${stats.pendingApprovals}</strong></div>
          <div class="kpi-card"><small>Total Bookings</small><strong>${stats.totalBookings}</strong></div>
          <div class="kpi-card"><small>Confirmed Bookings</small><strong style="color:var(--p-green);">${stats.confirmedBookings || 0}</strong></div>
          <div class="kpi-card"><small>Cancelled Bookings</small><strong style="color:var(--p-red);">${stats.cancelledBookings || 0}</strong></div>
          <div class="kpi-card"><small>Completed Bookings</small><strong>${stats.completedBookings || 0}</strong></div>
          <div class="kpi-card"><small>Pending Refunds</small><strong style="color:var(--p-amber);">${stats.pendingRefunds || 0}</strong></div>
          <div class="kpi-card"><small>Completed Refunds</small><strong>${stats.completedRefunds || 0}</strong></div>
          <div class="kpi-card"><small>Total Revenue</small><strong>${fmtMoney(stats.totalRevenue)}</strong></div>
          <div class="kpi-card"><small>Commission Earnings</small><strong style="color:var(--p-green);">${fmtMoney(stats.commissionEarnings)}</strong></div>
        </div>
        ${notifRes.notifications.length ? `
          <div class="card" style="margin-bottom:18px;padding:16px 20px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <strong>Live Booking &amp; System Notifications ${state.unreadCount ? `<span class="badge badge-pending">${state.unreadCount} unread</span>` : ''}</strong>
              ${state.unreadCount ? `<button class="btn btn-outline btn-sm" id="admMarkRead">Mark all read</button>` : ''}
            </div>
            ${notifRes.notifications.slice(0, 6).map(n => `
              <div style="padding:7px 0;border-top:1px solid rgba(255,255,255,0.08);font-size:13px;${n.is_read ? 'opacity:0.7;' : ''}">
                <strong>${esc(n.title)}</strong> <small style="color:var(--p-muted);">(${esc(n.created_at_ist || '')})</small> — <span style="color:var(--p-muted);">${esc(n.message)}</span>
              </div>
            `).join('')}
          </div>
        ` : ''}
        <div class="card">
          <h3>Quick Actions</h3>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">
            <button class="btn btn-primary" id="qaPending">Review Pending Approvals (${stats.pendingApprovals})</button>
            <button class="btn btn-outline" id="qaBookings">View Hotel Bookings (${stats.totalBookings})</button>
            <button class="btn btn-outline" id="qaSettings">Configure Default Commission (${stats.defaultCommissionRate}%)</button>
            <a href="/api/admin/backup" class="btn btn-outline">Download Database Backup (JSON)</a>
          </div>
        </div>
      `;
    } else if (state.tab === 'properties') {
      const { properties } = await api(`/api/admin/properties?status=${encodeURIComponent(state.filterStatus)}&q=${encodeURIComponent(state.searchQ)}`);
      content = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
          <h1 style="font-size:24px;">Property Management</h1>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input class="form-control" id="propSearchInp" value="${esc(state.searchQ)}" placeholder="Search name, city, owner..." style="width:220px;" />
            <select class="form-control" id="propStatusSel" style="width:180px;">
              <option value="">All statuses</option>
              ${['PENDING_APPROVAL','APPROVED','DRAFT','REJECTED','SUSPENDED'].map(s => `<option value="${s}" ${state.filterStatus === s ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}
            </select>
            <button class="btn btn-primary btn-sm" id="propFilterGo">Apply</button>
          </div>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr><th>Property</th><th>Owner (Private)</th><th>Rate / Comm</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${properties.length ? properties.map(p => `
                <tr>
                  <td>
                    <strong>${esc(p.name || 'Untitled')}</strong><br/>
                    <small>${esc(p.id)} · ${esc(p.address?.city || '')} · ${p.public_url ? `<a href="${esc(p.public_url)}" target="_blank" style="color:var(--p-blue);">${esc(p.public_url)}</a>` : 'No URL'}</small>
                  </td>
                  <td>
                    ${esc(p.owner?.first_name)} ${esc(p.owner?.last_name)}<br/>
                    <small>${esc(p.owner?.email)} · ${esc(p.verification?.private_phone || p.owner?.phone)}</small>
                  </td>
                  <td>${fmtMoney(p.pricing?.base_price || 0)}<br/><small>Comm: ${p.commission_rate}%</small></td>
                  <td>
                    <span class="badge badge-${p.status.toLowerCase()}">${esc(p.status.replace(/_/g, ' '))}</span><br/>
                    ${p.is_available === 0
                      ? `<small style="color:#ff4d4f;font-weight:800;">NOT AVAILABLE</small>`
                      : `<small style="color:#3ddc84;font-weight:800;">AVAILABLE</small>`}
                  </td>
                  <td>
                    <div style="display:flex;gap:4px;flex-wrap:wrap;">
                      ${p.status !== 'APPROVED' ? `<button class="btn btn-success btn-sm" data-p-act="approve|${esc(p.id)}">Approve</button>` : ''}
                      ${p.status !== 'REJECTED' ? `<button class="btn btn-danger-outline btn-sm" data-p-act="reject|${esc(p.id)}">Reject</button>` : ''}
                      ${p.status === 'APPROVED' ? `<button class="btn btn-outline btn-sm" data-p-act="suspend|${esc(p.id)}">Suspend</button>` : ''}
                      <button class="btn btn-outline btn-sm" data-p-act="commission|${esc(p.id)}">Comm %</button>
                    </div>
                  </td>
                </tr>
              `).join('') : `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--p-muted);">No properties found.</td></tr>`}
            </tbody>
          </table>
        </div>
      `;
    } else if (state.tab === 'owners') {
      const oqs = new URLSearchParams({
        q: state.ownQ || '',
        city: state.ownCity || '',
        state: state.ownState || '',
        status: state.ownStatus || '',
      });
      const { owners, cities, states, summary } = await api(`/api/admin/owners?${oqs.toString()}`);
      state._latestOwners = owners;
      content = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
          <h1 style="font-size:24px;">Hotel Owners (${owners.length})</h1>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="/api/admin/owners/export?format=csv" download class="btn btn-outline btn-sm">Export CSV</a>
            <a href="/api/admin/owners/export?format=excel" download class="btn btn-primary btn-sm">Export Excel</a>
          </div>
        </div>
        <div class="kpi-grid">
          <div class="kpi-card"><small>Total Registered Owners</small><strong>${summary?.total ?? owners.length}</strong></div>
          <div class="kpi-card"><small>Active Owners</small><strong style="color:var(--p-green);">${summary?.active ?? 0}</strong></div>
          <div class="kpi-card"><small>Suspended</small><strong style="color:var(--p-red);">${summary?.suspended ?? 0}</strong></div>
          <div class="kpi-card"><small>With Listed Properties</small><strong>${summary?.withProperties ?? 0}</strong></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <input class="form-control" id="ownSearchInp" value="${esc(state.ownQ || '')}" placeholder="Search name, email, phone, Owner ID..." style="width:240px;" />
          <select class="form-control" id="ownCitySel" style="width:145px;">
            <option value="">All cities</option>
            ${(cities || []).map(c => `<option value="${esc(c)}" ${state.ownCity === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
          <select class="form-control" id="ownStateSel" style="width:155px;">
            <option value="">All states</option>
            ${(states || []).map(s => `<option value="${esc(s)}" ${state.ownState === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
          </select>
          <select class="form-control" id="ownStatusSel" style="width:140px;">
            <option value="">All statuses</option>
            <option value="ACTIVE" ${state.ownStatus === 'ACTIVE' ? 'selected' : ''}>Active</option>
            <option value="SUSPENDED" ${state.ownStatus === 'SUSPENDED' ? 'selected' : ''}>Suspended</option>
          </select>
          <button class="btn btn-primary btn-sm" id="ownFilterBtn">Apply</button>
          <button class="btn btn-outline btn-sm" id="ownClearBtn">Clear</button>
        </div>
        <div class="data-table-wrap">
          <table class="data-table" style="min-width:920px;">
            <thead><tr><th>Owner ID &amp; Registered (IST)</th><th>Full Name &amp; Contact</th><th>Location</th><th>Properties</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${owners.length ? owners.map(o => `
                <tr>
                  <td><strong>${esc(o.owner_id || o.id)}</strong><br/><small>${esc(o.created_at_ist || '')}</small></td>
                  <td>
                    <strong>${esc(o.full_name || `${o.first_name} ${o.last_name}`)}</strong><br/>
                    <small>${esc(o.email)} (${o.email_verified ? '✓' : '—'})<br/>${esc(o.phone)} (${o.phone_verified ? '✓' : '—'})</small>
                  </td>
                  <td><small>${esc([o.village, o.city, o.state].filter(Boolean).join(', ') || 'Not provided')}${o.pincode ? `<br/>${esc(o.country || 'India')} – ${esc(o.pincode)}` : ''}</small></td>
                  <td>
                    <strong>${o.properties_count}</strong> listed · ${o.bookings_count || 0} bkgs<br/>
                    <small style="color:var(--p-muted);">${o.property_names?.length ? esc(o.property_names.slice(0, 2).join(', ')) : 'No property yet'}</small>
                  </td>
                  <td><span class="badge badge-${o.status.toLowerCase()}">${esc(o.status)}</span></td>
                  <td>
                    <div style="display:flex;gap:4px;flex-wrap:wrap;">
                      <button class="btn btn-outline btn-sm" data-owner-view="${esc(o.id)}">View Complete Profile</button>
                      <button class="btn btn-outline btn-sm" data-owner-props="${esc(o.email)}">Properties</button>
                      <button class="btn btn-outline btn-sm" data-owner-bks="${esc(o.property_names?.[0] || o.full_name || '')}">Bookings</button>
                      <button class="btn btn-sm ${o.status === 'ACTIVE' ? 'btn-danger-outline' : 'btn-success'}" data-owner-toggle="${esc(o.id)}|${o.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'}">
                        ${o.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                      </button>
                    </div>
                  </td>
                </tr>
              `).join('') : `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--p-muted);">No matching hotel owners found.</td></tr>`}
            </tbody>
          </table>
        </div>
        <div id="ownerProfileModalWrap"></div>
      `;
    } else if (state.tab === 'bookings') {
      const qs = new URLSearchParams({
        q: state.bkQ || '',
        propertyId: state.bkProperty || '',
        status: state.bkStatus || '',
        date: state.bkDate || '',
      });
      const { bookings, properties } = await api(`/api/admin/bookings?${qs.toString()}`);
      state._latestBookings = bookings;
      content = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
          <h1 style="font-size:24px;">Hotel Bookings (${bookings.length})</h1>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="/api/admin/bookings/export?format=csv" class="btn btn-outline btn-sm">Export CSV</a>
            <a href="/api/admin/bookings/export?format=excel" class="btn btn-primary btn-sm">Export Excel</a>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <input class="form-control" id="bkSearchInp" value="${esc(state.bkQ)}" placeholder="Search Booking ID, hotel, guest, phone..." style="width:240px;" />
          <input class="form-control" type="date" id="bkDateInp" value="${esc(state.bkDate)}" style="width:155px;" />
          <select class="form-control" id="bkPropSel" style="width:190px;">
            <option value="">All properties</option>
            ${(properties || []).map(pr => `<option value="${esc(pr.id)}" ${state.bkProperty === pr.id ? 'selected' : ''}>${esc(pr.name || pr.id)}</option>`).join('')}
          </select>
          <select class="form-control" id="bkStatusSel" style="width:160px;">
            <option value="">All statuses</option>
            ${ALL_BK_STATUSES.map(s => `<option value="${s}" ${state.bkStatus === s ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}
          </select>
          <button class="btn btn-primary btn-sm" id="bkFilterBtn">Apply</button>
          <button class="btn btn-outline btn-sm" id="bkClearBtn">Clear</button>
        </div>
        <div class="data-table-wrap">
          <table class="data-table" style="min-width:860px;">
            <thead><tr><th>Booking ID &amp; IST Time</th><th>Hotel / IDs</th><th>Guest Details</th><th>Stay &amp; Room</th><th>Amount &amp; Payment</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              ${bookings.length ? bookings.map(b => `
                <tr>
                  <td><strong>${esc(b.id)}</strong><br/><small>${esc(b.created_at_ist || b.created_at)}</small></td>
                  <td>
                    <strong>${esc(b.property_name)}</strong><br/>
                    <small>Prop: ${esc(b.property_id)}<br/>Owner: ${esc(b.owner_code || b.owner_user_id || '—')}</small>
                  </td>
                  <td>
                    <strong>${esc(b.guest_first_name)} ${esc(b.guest_last_name)}</strong><br/>
                    <small>${esc(b.guest_phone)}${b.guest_email ? `<br/>${esc(b.guest_email)}` : ''}<br/>${esc([b.guest_city, b.guest_country].filter(Boolean).join(', ') || '—')}</small>
                  </td>
                  <td>
                    ${esc(b.check_in)} → ${esc(b.check_out)}<br/>
                    <small>${b.total_days || (b.nights + 1)}D / ${b.nights}N · ${b.adults}A ${b.children}C · ${b.rooms_count}R<br/>${esc(b.room_name || '')}</small>
                  </td>
                  <td>
                    <strong>${fmtMoney(b.total_amount)}</strong><br/>
                    <small>Night: ${fmtMoney(b.price_per_night || 0)} · Comm: ${fmtMoney(b.commission_amount)}<br/><span class="badge badge-${b.payment_status.toLowerCase()}">${esc(b.payment_status.replace(/_/g, ' '))}</span></small>
                  </td>
                  <td>
                    <select class="form-control" style="font-size:12px;padding:4px;" data-abk-status="${esc(b.id)}">
                      ${ALL_BK_STATUSES.map(s => `<option value="${s}" ${b.status === s ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}
                    </select>
                  </td>
                  <td><button class="btn btn-outline btn-sm" data-abk-view="${esc(b.id)}">Details</button></td>
                </tr>
              `).join('') : `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--p-muted);">No matching bookings recorded.</td></tr>`}
            </tbody>
          </table>
        </div>
        <div id="bkDetailModalWrap"></div>
      `;
    } else if (state.tab === 'cancelled') {
      const qs = new URLSearchParams({
        q: state.cbQ || '',
        propertyId: state.cbProp || '',
        date: state.cbDate || '',
        refundStatus: state.cbRef || '',
      });
      const { bookings, properties } = await api(`/api/admin/cancelled-bookings?${qs.toString()}`);
      state._latestCancelled = bookings;
      content = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
          <h1 style="font-size:24px;">Cancelled Bookings (${bookings.length})</h1>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="/api/admin/cancelled-bookings/export?format=csv" class="btn btn-outline btn-sm">Export CSV</a>
            <a href="/api/admin/cancelled-bookings/export?format=excel" class="btn btn-primary btn-sm">Export Excel</a>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <input class="form-control" id="cbSearchInp" value="${esc(state.cbQ || '')}" placeholder="Search customer or Booking ID..." style="width:220px;" />
          <select class="form-control" id="cbPropSel" style="width:180px;">
            <option value="">All hotels</option>
            ${(properties || []).map(pr => `<option value="${esc(pr.id)}" ${state.cbProp === pr.id ? 'selected' : ''}>${esc(pr.name || pr.id)}</option>`).join('')}
          </select>
          <input class="form-control" type="date" id="cbDateInp" value="${esc(state.cbDate || '')}" style="width:155px;" />
          <select class="form-control" id="cbRefSel" style="width:165px;">
            <option value="">All refund states</option>
            ${['PENDING','COMPLETED','NOT_APPLICABLE','NONE'].map(rs => `<option value="${rs}" ${state.cbRef === rs ? 'selected' : ''}>${rs.replace(/_/g, ' ')}</option>`).join('')}
          </select>
          <button class="btn btn-primary btn-sm" id="cbFilterBtn">Apply</button>
          <button class="btn btn-outline btn-sm" id="cbClearBtn">Clear</button>
        </div>
        <div class="data-table-wrap">
          <table class="data-table" style="min-width:900px;">
            <thead><tr><th>Booking ID &amp; IST</th><th>Hotel</th><th>Customer</th><th>Stay</th><th>Charge / Refund</th><th>Refund Status</th><th>Details</th></tr></thead>
            <tbody>
              ${bookings.length ? bookings.map(b => `
                <tr>
                  <td><strong>${esc(b.id)}</strong><br/><small>Cancelled: ${esc(b.cancelled_at_ist)}<br/>By: ${esc(b.cancelled_by || 'ADMIN')}</small></td>
                  <td>${esc(b.property_name)}</td>
                  <td><strong>${esc(b.guest_first_name)} ${esc(b.guest_last_name)}</strong><br/><small>${esc(b.guest_phone)}${b.guest_email ? `<br/>${esc(b.guest_email)}` : ''}</small></td>
                  <td>${esc(b.check_in)} → ${esc(b.check_out)}<br/><small>${b.nights}N · ${b.rooms_count}R</small></td>
                  <td>Total: ${fmtMoney(b.total_amount)}<br/><small>Charge: ${fmtMoney(b.cancellation_charge || 0)}<br/>Refund: ${fmtMoney(b.refund_amount || 0)}</small></td>
                  <td>
                    <select class="form-control" style="font-size:11.5px;padding:4px;" data-refund-sel="${esc(b.id)}">
                      ${['NONE','NOT_APPLICABLE','PENDING','COMPLETED'].map(rs => `<option value="${rs}" ${(b.refund_status || 'NONE') === rs ? 'selected' : ''}>${rs.replace(/_/g, ' ')}</option>`).join('')}
                    </select>
                  </td>
                  <td><button class="btn btn-outline btn-sm" data-cb-view="${esc(b.id)}">View</button></td>
                </tr>
              `).join('') : `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--p-muted);">No cancelled bookings found.</td></tr>`}
            </tbody>
          </table>
        </div>
        <div id="cbDetailModalWrap"></div>
      `;
    } else if (state.tab === 'enquiries') {
      const { enquiries, summary } = await api(`/api/admin/enquiries?q=${encodeURIComponent(state.enqQ || '')}&status=${encodeURIComponent(state.enqStatus || '')}`);
      state._latestEnquiries = enquiries;
      content = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
          <h1 style="font-size:24px;">Contact Us Enquiries (${summary.total})</h1>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="/api/admin/enquiries/export?format=csv" class="btn btn-outline btn-sm">Export CSV</a>
            <a href="/api/admin/enquiries/export?format=excel" class="btn btn-primary btn-sm">Export Excel</a>
          </div>
        </div>
        <div class="kpi-grid">
          <div class="kpi-card"><small>Total Enquiries</small><strong>${summary.total}</strong></div>
          <div class="kpi-card"><small>Unread</small><strong style="color:var(--p-amber);">${summary.unread}</strong></div>
          <div class="kpi-card"><small>New</small><strong style="color:var(--p-yellow);">${summary.newCount}</strong></div>
          <div class="kpi-card"><small>Resolved</small><strong style="color:var(--p-green);">${summary.resolved}</strong></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <input class="form-control" id="enqSearchInp" value="${esc(state.enqQ || '')}" placeholder="Search name, email, subject, message..." style="width:250px;" />
          <select class="form-control" id="enqStatusSel" style="width:165px;">
            <option value="">All statuses</option>
            ${['NEW','READ','IN_PROGRESS','REPLIED','RESOLVED'].map(s => `<option value="${s}" ${state.enqStatus === s ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}
          </select>
          <button class="btn btn-primary btn-sm" id="enqFilterBtn">Filter</button>
        </div>
        <div class="data-table-wrap">
          <table class="data-table" style="min-width:860px;">
            <thead><tr><th>Enquiry ID &amp; IST</th><th>Customer</th><th>Subject &amp; Message</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${enquiries.length ? enquiries.map(en => `
                <tr style="${!en.is_read ? 'background:rgba(255,196,0,0.06);' : ''}">
                  <td><strong>${esc(en.id)}</strong>${!en.is_read ? ` <span class="badge badge-pending" style="font-size:9px;">New</span>` : ''}<br/><small>${esc(en.created_at_ist)}</small></td>
                  <td><strong>${esc(en.full_name)}</strong><br/><small>${esc(en.email)}${en.phone ? `<br/>${esc(en.phone)}` : ''}</small></td>
                  <td><strong>${esc(en.subject)}</strong><br/><small style="color:var(--p-muted);">${esc((en.message || '').slice(0, 80))}${(en.message || '').length > 80 ? '…' : ''}</small></td>
                  <td>
                    <select class="form-control" style="font-size:11.5px;padding:4px;" data-enq-status="${esc(en.id)}">
                      ${['NEW','READ','IN_PROGRESS','REPLIED','RESOLVED'].map(s => `<option value="${s}" ${en.status === s ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}
                    </select>
                  </td>
                  <td>
                    <div style="display:flex;gap:4px;flex-wrap:wrap;">
                      <button class="btn btn-outline btn-sm" data-enq-view="${esc(en.id)}">View Full Message</button>
                      ${!en.is_read ? `<button class="btn btn-outline btn-sm" data-enq-read="${esc(en.id)}">Mark as Read</button>` : ''}
                      ${en.status !== 'RESOLVED' ? `<button class="btn btn-success btn-sm" data-enq-resolve="${esc(en.id)}">Mark as Resolved</button>` : ''}
                      <a class="btn btn-outline btn-sm" href="mailto:${esc(en.email)}?subject=${encodeURIComponent(`Re: ${en.subject}`)}">Reply via Email</a>
                      ${en.phone ? `<a class="btn btn-outline btn-sm" href="tel:${esc(String(en.phone).replace(/\s+/g, ''))}">Call Customer</a>` : ''}
                      <button class="btn btn-danger-outline btn-sm" data-enq-del="${esc(en.id)}">Delete</button>
                    </div>
                  </td>
                </tr>
              `).join('') : `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--p-muted);">No contact enquiries yet.</td></tr>`}
            </tbody>
          </table>
        </div>
        <div id="enqModalWrap"></div>
      `;
    } else if (state.tab === 'emails') {
      const q = state.emailQ || '';
      const tFilter = state.emailType || '';
      const cFilter = state.emailConsent || '';
      const [{ emails, summary }, { campaigns }] = await Promise.all([
        api(`/api/admin/emails?q=${encodeURIComponent(q)}&type=${encodeURIComponent(tFilter)}&consent=${encodeURIComponent(cFilter)}`),
        api('/api/admin/campaigns'),
      ]);
      content = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
          <h1 style="font-size:24px;">All Email Addresses</h1>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="/api/admin/emails/export?format=csv" class="btn btn-outline btn-sm">Export CSV</a>
            <a href="/api/admin/emails/export?format=excel" class="btn btn-primary btn-sm">Export Excel</a>
          </div>
        </div>
        <div class="kpi-grid">
          <div class="kpi-card"><small>Total Saved Emails</small><strong>${summary.total}</strong></div>
          <div class="kpi-card"><small>Marketing Opted-In</small><strong style="color:var(--p-green);">${summary.optedIn}</strong></div>
          <div class="kpi-card"><small>Unsubscribed</small><strong style="color:var(--p-red);">${summary.unsubscribed}</strong></div>
          <div class="kpi-card"><small>Owners / Customers / Subs</small><strong style="font-size:18px;">${summary.owners} / ${summary.customers} / ${summary.subscribers}</strong></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <input class="form-control" id="emlSearch" value="${esc(q)}" placeholder="Search name, email, phone, source..." style="width:240px;" />
          <select class="form-control" id="emlType" style="width:160px;">
            <option value="">All user types</option>
            ${['Customer','Hotel Owner','Subscriber'].map(x => `<option value="${x}" ${tFilter === x ? 'selected' : ''}>${x}</option>`).join('')}
          </select>
          <select class="form-control" id="emlConsent" style="width:170px;">
            <option value="">All consent states</option>
            <option value="opted_in" ${cFilter === 'opted_in' ? 'selected' : ''}>Opted In</option>
            <option value="no_consent" ${cFilter === 'no_consent' ? 'selected' : ''}>No Consent</option>
            <option value="unsubscribed" ${cFilter === 'unsubscribed' ? 'selected' : ''}>Unsubscribed</option>
          </select>
          <button class="btn btn-primary btn-sm" id="emlFilterBtn">Filter</button>
        </div>
        <div class="data-table-wrap" style="margin-bottom:20px;">
          <table class="data-table">
            <thead><tr><th>Full Name</th><th>Email Address</th><th>Phone</th><th>User Type</th><th>Source</th><th>Registered</th><th>Consent</th><th>Actions</th></tr></thead>
            <tbody>
              ${emails.length ? emails.map(e => `
                <tr>
                  <td><strong>${esc(e.full_name || '—')}</strong></td>
                  <td>${esc(e.email)}</td>
                  <td>${esc(e.phone || '—')}</td>
                  <td><span class="badge badge-draft">${esc(e.user_type)}</span></td>
                  <td><small>${esc(e.source)}</small></td>
                  <td><small>${esc((e.created_at || '').replace('T', ' ').slice(0, 16))}</small></td>
                  <td>${e.unsubscribed ? '<span class="badge badge-rejected">Unsubscribed</span>' : e.marketing_consent ? '<span class="badge badge-approved">Opted In</span>' : '<span class="badge badge-pending">No Consent</span>'}</td>
                  <td>
                    <div style="display:flex;gap:4px;">
                      <button class="btn btn-outline btn-sm" data-eml-toggle="${esc(e.id)}|${e.unsubscribed ? '0' : '1'}">${e.unsubscribed ? 'Restore' : 'Unsubscribe'}</button>
                      <button class="btn btn-danger-outline btn-sm" data-eml-del="${esc(e.id)}">Delete</button>
                    </div>
                  </td>
                </tr>
              `).join('') : `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--p-muted);">No matching email addresses.</td></tr>`}
            </tbody>
          </table>
        </div>
        <div class="card" style="margin-bottom:18px;">
          <h3 style="margin-bottom:10px;">Send Promotional Offer (Opted-In Users Only: ${summary.optedIn})</h3>
          <form id="campAllForm">
            <div class="form-group"><label>Subject *</label><input class="form-control" id="campSubj" required placeholder="e.g. Weekend Deals: Save 20% on KAYSTA.com!" /></div>
            <div class="form-group"><label>Offer Message *</label><textarea class="form-control" id="campBody" rows="3" required placeholder="Write your hotel offer or promotion. An unsubscribe link is added automatically."></textarea></div>
            <button class="btn btn-primary" type="submit">Send to Opted-In Users</button>
          </form>
        </div>
        ${campaigns.length ? `<div class="card"><h4 style="margin-bottom:8px;">Recent Campaigns</h4>${campaigns.slice(0, 5).map(c => `<div style="padding:6px 0;border-top:1px solid rgba(255,255,255,0.08);font-size:13px;"><strong>${esc(c.subject)}</strong> · ${c.recipients_count} recipient(s) · <small>${esc(c.provider)} · ${esc(c.created_at.replace('T',' ').slice(0,16))}</small></div>`).join('')}</div>` : ''}
      `;
    } else if (state.tab === 'subscribers') {
      const q = state.subQ || '';
      const sFilter = state.subStatus || '';
      const { subscribers, summary } = await api(`/api/admin/subscribers?q=${encodeURIComponent(q)}&status=${encodeURIComponent(sFilter)}`);
      content = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
          <h1 style="font-size:24px;">Email Subscribers</h1>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="/api/admin/subscribers/export?format=csv" class="btn btn-outline btn-sm">Export CSV</a>
            <a href="/api/admin/subscribers/export?format=excel" class="btn btn-primary btn-sm">Export Excel</a>
          </div>
        </div>
        <div class="kpi-grid">
          <div class="kpi-card"><small>Total Subscribers</small><strong>${summary.total}</strong></div>
          <div class="kpi-card"><small>Active</small><strong style="color:var(--p-green);">${summary.active}</strong></div>
          <div class="kpi-card"><small>Unsubscribed</small><strong style="color:var(--p-red);">${summary.unsubscribed}</strong></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <input class="form-control" id="subSearch" value="${esc(q)}" placeholder="Search subscriber ID or email..." style="width:240px;" />
          <select class="form-control" id="subStatusSel" style="width:170px;">
            <option value="">All statuses</option>
            <option value="ACTIVE" ${sFilter === 'ACTIVE' ? 'selected' : ''}>Active</option>
            <option value="UNSUBSCRIBED" ${sFilter === 'UNSUBSCRIBED' ? 'selected' : ''}>Unsubscribed</option>
          </select>
          <button class="btn btn-primary btn-sm" id="subFilterBtn">Filter</button>
        </div>
        <div class="data-table-wrap" style="margin-bottom:20px;">
          <table class="data-table">
            <thead><tr><th>Subscriber ID</th><th>Email Address</th><th>Subscribed Date &amp; Time</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${subscribers.length ? subscribers.map(s => `
                <tr>
                  <td><strong>${esc(s.id)}</strong></td>
                  <td>${esc(s.email)}</td>
                  <td><small>${esc((s.subscribed_at || '').replace('T', ' ').slice(0, 16))}</small></td>
                  <td><span class="badge ${s.status === 'ACTIVE' ? 'badge-approved' : 'badge-rejected'}">${s.status === 'ACTIVE' ? 'Active' : 'Unsubscribed'}</span></td>
                  <td>
                    <div style="display:flex;gap:4px;">
                      <button class="btn btn-outline btn-sm" data-sub-toggle="${esc(s.id)}|${s.status === 'ACTIVE' ? 'UNSUBSCRIBED' : 'ACTIVE'}">${s.status === 'ACTIVE' ? 'Unsubscribe' : 'Reactivate'}</button>
                      <button class="btn btn-danger-outline btn-sm" data-sub-del="${esc(s.id)}">Delete</button>
                    </div>
                  </td>
                </tr>
              `).join('') : `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--p-muted);">No newsletter subscribers yet.</td></tr>`}
            </tbody>
          </table>
        </div>
        <div class="card">
          <h3 style="margin-bottom:10px;">Send Newsletter to Active Subscribers (${summary.active})</h3>
          <form id="campSubForm">
            <div class="form-group"><label>Subject *</label><input class="form-control" id="subCampSubj" required placeholder="e.g. Exclusive Deals This Week on KAYSTA.com" /></div>
            <div class="form-group"><label>Newsletter Message *</label><textarea class="form-control" id="subCampBody" rows="3" required placeholder="Write hotel deals & offers. An unsubscribe link is added automatically."></textarea></div>
            <button class="btn btn-primary" type="submit">Send Newsletter</button>
          </form>
        </div>
      `;
    } else if (state.tab === 'settings') {
      const { stats } = await api('/api/admin/overview');
      content = `
        <div class="card" style="max-width:520px;">
          <h2 class="card-title">Pricing &amp; Commission Settings</h2>
          <form id="admSettingsForm">
            <div class="form-group"><label>Default KAYSTA.com commission rate (%)</label><input class="form-control" type="number" step="0.5" min="0" max="50" id="setComm" value="${stats.defaultCommissionRate}" required /></div>
            <div class="form-group"><label>Default guest tax rate (%)</label><input class="form-control" type="number" step="0.5" min="0" max="30" id="setTax" value="${stats.defaultTaxRate}" required /></div>
            <button class="btn btn-primary" type="submit">Save platform settings</button>
          </form>
        </div>
      `;
    } else {
      const { logs } = await api('/api/admin/audit-logs');
      content = `
        <h1 style="font-size:24px;margin-bottom:14px;">Security Audit Logs</h1>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr><th>Time</th><th>Actor Role</th><th>Action</th><th>Entity</th><th>IP</th></tr></thead>
            <tbody>
              ${logs.map(l => `
                <tr>
                  <td><small>${esc(l.created_at.replace('T', ' ').slice(0, 19))}</small></td>
                  <td>${esc(l.actor_role || 'GUEST')}</td>
                  <td><strong>${esc(l.action)}</strong></td>
                  <td><small>${esc(l.entity_type)} ${esc(l.entity_id || '')}</small></td>
                  <td><small>${esc(l.ip || '')}</small></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    root.innerHTML = `
      <div class="dash-shell">
        <aside class="dash-sidebar">
          <h4>Super Admin</h4>
          ${tabs.map(([k, lbl]) => {
            const badge = k === 'bookings' && state.unreadCount ? ` <span class="badge badge-pending" style="margin-left:auto;">${state.unreadCount}</span>`
              : k === 'enquiries' && unreadEnq ? ` <span class="badge badge-pending" style="margin-left:auto;">${unreadEnq}</span>` : '';
            return `<button class="nav-item ${state.tab === k ? 'active' : ''}" data-atab="${k}">${lbl}${badge}</button>`;
          }).join('')}
        </aside>
        <section class="dash-main">${content}</section>
      </div>
    `;

    root.querySelectorAll('[data-atab]').forEach(btn => { btn.onclick = () => { state.tab = btn.getAttribute('data-atab'); renderShell(); }; });
    const qp = document.getElementById('qaPending'); if (qp) qp.onclick = () => { state.tab = 'properties'; state.filterStatus = 'PENDING_APPROVAL'; renderShell(); };
    const qb = document.getElementById('qaBookings'); if (qb) qb.onclick = () => { state.tab = 'bookings'; renderShell(); };
    const qs = document.getElementById('qaSettings'); if (qs) qs.onclick = () => { state.tab = 'settings'; renderShell(); };
    const mr = document.getElementById('admMarkRead'); if (mr) mr.onclick = async () => { await api('/api/admin/notifications/read', { method: 'POST' }); toast('All notifications marked read.'); renderShell(); };
    const fg = document.getElementById('propFilterGo'); if (fg) fg.onclick = () => { state.searchQ = document.getElementById('propSearchInp').value; state.filterStatus = document.getElementById('propStatusSel').value; renderShell(); };
    const bkf = document.getElementById('bkFilterBtn');
    if (bkf) bkf.onclick = () => {
      state.bkQ = document.getElementById('bkSearchInp').value;
      state.bkDate = document.getElementById('bkDateInp').value;
      state.bkProperty = document.getElementById('bkPropSel').value;
      state.bkStatus = document.getElementById('bkStatusSel').value;
      renderShell();
    };
    const bkc = document.getElementById('bkClearBtn');
    if (bkc) bkc.onclick = () => { state.bkQ = ''; state.bkDate = ''; state.bkProperty = ''; state.bkStatus = ''; renderShell(); };
    root.querySelectorAll('[data-abk-view]').forEach(btn => {
      btn.onclick = () => {
        const bid = btn.getAttribute('data-abk-view');
        const b = (state._latestBookings || []).find(x => x.id === bid);
        if (!b) return;
        const wrap = document.getElementById('bkDetailModalWrap');
        wrap.innerHTML = `
          <div style="position:fixed;inset:0;background:rgba(0,0,0,0.72);z-index:300;display:flex;align-items:center;justify-content:center;padding:16px;" id="bkModalBg">
            <div class="card" style="max-width:640px;width:100%;max-height:88vh;overflow-y:auto;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                <h2 style="margin:0;">Booking ${esc(b.id)}</h2>
                <button class="btn btn-outline btn-sm" id="bkModalClose">Close ×</button>
              </div>
              <div class="calc-line"><span>Hotel / Property ID</span><strong>${esc(b.property_name)} (${esc(b.property_id)})</strong></div>
              <div class="calc-line"><span>Owner ID</span><strong>${esc(b.owner_code || b.owner_user_id || '—')}</strong></div>
              <div class="calc-line"><span>Created Date &amp; Time (IST)</span><strong>${esc(b.created_at_ist || b.created_at)}</strong></div>
              <div class="calc-line"><span>Main Guest</span><strong>${esc(b.guest_first_name)} ${esc(b.guest_last_name)}</strong></div>
              <div class="calc-line"><span>Phone / Email</span><strong>${esc(b.guest_phone)}${b.guest_email ? ` · ${esc(b.guest_email)}` : ''}</strong></div>
              <div class="calc-line"><span>City / Country</span><strong>${esc(b.guest_city || '—')}, ${esc(b.guest_country || '—')}</strong></div>
              <div class="calc-line"><span>Stay Dates</span><strong>${esc(b.check_in)} → ${esc(b.check_out)} (${b.total_days || (b.nights + 1)}D / ${b.nights}N)</strong></div>
              <div class="calc-line"><span>Occupancy / Room</span><strong>${b.adults} Adult, ${b.children} Child · ${b.rooms_count} Room (${esc(b.room_name || '')})</strong></div>
              <div class="calc-line"><span>Price/Night / Total</span><strong>${fmtMoney(b.price_per_night || 0)} · ${fmtMoney(b.total_amount)}</strong></div>
              <div class="calc-line"><span>Payment / Status</span><strong>${esc(b.payment_status)} / ${esc(b.status)}</strong></div>
              ${b.special_requests ? `<div class="alert alert-info" style="margin-top:10px;"><strong>Message:</strong> ${esc(b.special_requests)}</div>` : ''}
              <div style="margin-top:12px;"><a href="/api/bookings/${encodeURIComponent(b.id)}/confirmation.pdf" class="btn btn-primary btn-sm">Download Confirmation PDF</a></div>
              <h4 style="margin-top:16px;margin-bottom:6px;color:var(--p-yellow);">Status History Timeline</h4>
              ${(b.status_history || []).length ? b.status_history.map(h => `
                <div style="font-size:12.5px;padding:6px 0;border-top:1px solid rgba(255,255,255,0.08);">
                  <strong>${esc(h.old_status || 'NEW')} → ${esc(h.new_status)}</strong> · <small>${esc(h.actor_role)} · ${esc(h.created_at_ist || h.created_at)}</small>
                  ${h.note ? `<div style="color:var(--p-muted);">${esc(h.note)}</div>` : ''}
                </div>
              `).join('') : '<small style="color:var(--p-muted);">No status transitions logged yet.</small>'}
            </div>
          </div>
        `;
        document.getElementById('bkModalClose').onclick = () => { wrap.innerHTML = ''; };
        document.getElementById('bkModalBg').onclick = (e) => { if (e.target.id === 'bkModalBg') wrap.innerHTML = ''; };
      };
    });

    root.querySelectorAll('[data-p-act]').forEach(btn => {
      btn.onclick = async () => {
        const [act, pid] = btn.getAttribute('data-p-act').split('|');
        let body = {};
        if (act === 'reject') {
          const reason = window.prompt('Enter rejection reason for the owner:');
          if (!reason) return;
          body = { reason };
        } else if (act === 'commission') {
          const rate = window.prompt('Enter custom commission % (leave blank to use platform default):');
          if (rate === null) return;
          body = { commissionRate: rate.trim() === '' ? null : Number(rate) };
        }
        await api(`/api/admin/properties/${pid}/${act}`, { method: 'PUT', body });
        toast(`Property updated (${act}).`);
        renderShell();
      };
    });

    const ownF = document.getElementById('ownFilterBtn');
    if (ownF) ownF.onclick = () => {
      state.ownQ = document.getElementById('ownSearchInp').value;
      state.ownCity = document.getElementById('ownCitySel').value;
      state.ownState = document.getElementById('ownStateSel').value;
      state.ownStatus = document.getElementById('ownStatusSel').value;
      renderShell();
    };
    const ownC = document.getElementById('ownClearBtn');
    if (ownC) ownC.onclick = () => { state.ownQ = ''; state.ownCity = ''; state.ownState = ''; state.ownStatus = ''; renderShell(); };
    root.querySelectorAll('[data-owner-props]').forEach(btn => {
      btn.onclick = () => { state.tab = 'properties'; state.filterStatus = ''; state.searchQ = btn.getAttribute('data-owner-props'); renderShell(); };
    });
    root.querySelectorAll('[data-owner-bks]').forEach(btn => {
      btn.onclick = () => { state.tab = 'bookings'; state.bkQ = btn.getAttribute('data-owner-bks'); state.bkProperty = ''; state.bkStatus = ''; state.bkDate = ''; renderShell(); };
    });
    root.querySelectorAll('[data-owner-view]').forEach(btn => {
      btn.onclick = () => {
        const o = (state._latestOwners || []).find(x => x.id === btn.getAttribute('data-owner-view'));
        if (!o) return;
        const wrap = document.getElementById('ownerProfileModalWrap');
        wrap.innerHTML = `
          <div style="position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:300;display:flex;align-items:center;justify-content:center;padding:16px;" id="ownModalBg">
            <div class="card" style="max-width:600px;width:100%;max-height:88vh;overflow-y:auto;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                <h2 style="margin:0;">Hotel Owner Profile — ${esc(o.owner_id || o.id)}</h2>
                <button class="btn btn-outline btn-sm" id="ownModalClose">Close ×</button>
              </div>
              <div class="calc-line"><span>Full Name</span><strong>${esc(o.full_name)}</strong></div>
              <div class="calc-line"><span>First / Last Name</span><strong>${esc(o.first_name)} / ${esc(o.last_name)}</strong></div>
              <div class="calc-line"><span>Mobile Number</span><strong>${esc(o.phone)} (${o.phone_verified ? 'Verified' : 'Unverified'})</strong></div>
              <div class="calc-line"><span>Email Address</span><strong>${esc(o.email)} (${o.email_verified ? 'Verified' : 'Unverified'})</strong></div>
              <div class="calc-line"><span>Village / Town</span><strong>${esc(o.village || 'Not provided')}</strong></div>
              <div class="calc-line"><span>City / State</span><strong>${esc([o.city, o.state].filter(Boolean).join(', ') || 'Not provided')}</strong></div>
              <div class="calc-line"><span>Country / PIN Code</span><strong>${esc(o.country || 'India')} ${o.pincode ? `– ${esc(o.pincode)}` : ''}</strong></div>
              <div class="calc-line"><span>Registered Date &amp; Time (IST)</span><strong>${esc(o.created_at_ist || o.created_at)}</strong></div>
              <div class="calc-line"><span>Account Status</span><strong><span class="badge badge-${o.status.toLowerCase()}">${esc(o.status)}</span></strong></div>
              <div class="calc-line"><span>Total Listed Properties</span><strong>${o.properties_count}</strong></div>
              <h4 style="margin-top:14px;margin-bottom:6px;color:var(--p-yellow);">Listed Properties</h4>
              ${(o.listed_properties || []).length ? o.listed_properties.map(pr => `
                <div style="padding:6px 0;border-top:1px solid rgba(255,255,255,0.08);font-size:13px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <span><strong>${esc(pr.name)}</strong> (${esc(pr.id)}${pr.city ? `, ${esc(pr.city)}` : ''})</span>
                  <span class="badge badge-${pr.status.toLowerCase()}">${esc(pr.status.replace(/_/g, ' '))}</span>
                </div>
              `).join('') : '<small style="color:var(--p-muted);">No properties listed yet.</small>'}
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;">
                <button class="btn btn-primary btn-sm" id="ownModalPropsBtn">View Listed Properties</button>
                <button class="btn btn-outline btn-sm" id="ownModalBksBtn">View Bookings</button>
              </div>
            </div>
          </div>
        `;
        document.getElementById('ownModalClose').onclick = () => { wrap.innerHTML = ''; };
        document.getElementById('ownModalBg').onclick = (e) => { if (e.target.id === 'ownModalBg') wrap.innerHTML = ''; };
        document.getElementById('ownModalPropsBtn').onclick = () => { state.tab = 'properties'; state.filterStatus = ''; state.searchQ = o.email; renderShell(); };
        document.getElementById('ownModalBksBtn').onclick = () => { state.tab = 'bookings'; state.bkQ = o.property_names?.[0] || o.full_name; state.bkProperty = ''; state.bkStatus = ''; state.bkDate = ''; renderShell(); };
      };
    });

    root.querySelectorAll('[data-owner-toggle]').forEach(btn => {
      btn.onclick = async () => {
        const [uid, status] = btn.getAttribute('data-owner-toggle').split('|');
        await api(`/api/admin/owners/${uid}/status`, { method: 'PUT', body: { status } });
        toast(`Owner account set to ${status}.`);
        renderShell();
      };
    });

    root.querySelectorAll('[data-abk-status]').forEach(sel => {
      sel.onchange = async () => {
        try {
          await api(`/api/admin/bookings/${sel.getAttribute('data-abk-status')}/status`, { method: 'PUT', body: { status: sel.value } });
          toast(`Booking status synchronized to ${sel.value.replace(/_/g, ' ')}.`);
          renderShell();
        } catch (err) {
          toast(err.message);
          renderShell();
        }
      };
    });

    const sf = document.getElementById('admSettingsForm');
    if (sf) sf.onsubmit = async (e) => {
      e.preventDefault();
      await api('/api/admin/settings', { method: 'PUT', body: { defaultCommissionRate: Number(document.getElementById('setComm').value), defaultTaxRate: Number(document.getElementById('setTax').value) } });
      toast('Platform settings saved!');
      renderShell();
    };

    // Cancelled Bookings bindings
    const cbf = document.getElementById('cbFilterBtn');
    if (cbf) cbf.onclick = () => { state.cbQ = document.getElementById('cbSearchInp').value; state.cbProp = document.getElementById('cbPropSel').value; state.cbDate = document.getElementById('cbDateInp').value; state.cbRef = document.getElementById('cbRefSel').value; renderShell(); };
    const cbc = document.getElementById('cbClearBtn');
    if (cbc) cbc.onclick = () => { state.cbQ = ''; state.cbProp = ''; state.cbDate = ''; state.cbRef = ''; renderShell(); };
    root.querySelectorAll('[data-refund-sel]').forEach(sel => {
      sel.onchange = async () => {
        try {
          await api(`/api/admin/cancelled-bookings/${sel.getAttribute('data-refund-sel')}/refund`, { method: 'PUT', body: { refundStatus: sel.value } });
          toast(`Refund status updated to ${sel.value.replace(/_/g, ' ')}.`);
          renderShell();
        } catch (err) { toast(err.message); renderShell(); }
      };
    });
    root.querySelectorAll('[data-cb-view]').forEach(btn => {
      btn.onclick = () => {
        const b = (state._latestCancelled || []).find(x => x.id === btn.getAttribute('data-cb-view'));
        if (!b) return;
        const wrap = document.getElementById('cbDetailModalWrap');
        wrap.innerHTML = `
          <div style="position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:300;display:flex;align-items:center;justify-content:center;padding:16px;" id="cbModalBg">
            <div class="card" style="max-width:580px;width:100%;max-height:88vh;overflow-y:auto;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                <h2 style="margin:0;">Cancelled Booking ${esc(b.id)}</h2>
                <button class="btn btn-outline btn-sm" id="cbModalClose">Close ×</button>
              </div>
              <div class="calc-line"><span>Hotel</span><strong>${esc(b.property_name)}</strong></div>
              <div class="calc-line"><span>Customer</span><strong>${esc(b.guest_first_name)} ${esc(b.guest_last_name)}</strong></div>
              <div class="calc-line"><span>Phone / Email</span><strong>${esc(b.guest_phone)}${b.guest_email ? ` · ${esc(b.guest_email)}` : ''}</strong></div>
              <div class="calc-line"><span>Booked On (IST)</span><strong>${esc(b.created_at_ist)}</strong></div>
              <div class="calc-line"><span>Cancelled On (IST)</span><strong>${esc(b.cancelled_at_ist)}</strong></div>
              <div class="calc-line"><span>Cancelled By</span><strong>${esc(b.cancelled_by || 'CUSTOMER')}</strong></div>
              <div class="calc-line"><span>Cancellation Reason</span><strong>${esc(b.cancellation_reason || 'Not provided')}</strong></div>
              <div class="calc-line"><span>Stay Dates</span><strong>${esc(b.check_in)} → ${esc(b.check_out)} (${b.nights}N, ${b.rooms_count}R)</strong></div>
              <div class="calc-line"><span>Total / Charge / Refund</span><strong>${fmtMoney(b.total_amount)} / ${fmtMoney(b.cancellation_charge || 0)} / ${fmtMoney(b.refund_amount || 0)}</strong></div>
              <div class="calc-line"><span>Refund Status</span><strong>${esc(b.refund_status || 'NONE')}</strong></div>
              <div style="margin-top:12px;"><a href="/api/bookings/${encodeURIComponent(b.id)}/confirmation.pdf" class="btn btn-primary btn-sm">Download Cancellation Summary PDF</a></div>
            </div>
          </div>
        `;
        document.getElementById('cbModalClose').onclick = () => { wrap.innerHTML = ''; };
        document.getElementById('cbModalBg').onclick = (e) => { if (e.target.id === 'cbModalBg') wrap.innerHTML = ''; };
      };
    });

    // Contact Us Enquiries bindings
    const eqf = document.getElementById('enqFilterBtn');
    if (eqf) eqf.onclick = () => { state.enqQ = document.getElementById('enqSearchInp').value; state.enqStatus = document.getElementById('enqStatusSel').value; renderShell(); };
    root.querySelectorAll('[data-enq-status]').forEach(sel => {
      sel.onchange = async () => {
        await api(`/api/admin/enquiries/${sel.getAttribute('data-enq-status')}/status`, { method: 'PUT', body: { status: sel.value } });
        toast(`Enquiry marked ${sel.value.replace(/_/g, ' ')}.`);
        renderShell();
      };
    });
    root.querySelectorAll('[data-enq-read]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/admin/enquiries/${btn.getAttribute('data-enq-read')}/status`, { method: 'PUT', body: { status: 'READ' } });
        toast('Enquiry marked as Read.');
        renderShell();
      };
    });
    root.querySelectorAll('[data-enq-resolve]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/admin/enquiries/${btn.getAttribute('data-enq-resolve')}/status`, { method: 'PUT', body: { status: 'RESOLVED' } });
        toast('Enquiry marked as Resolved.');
        renderShell();
      };
    });
    root.querySelectorAll('[data-enq-del]').forEach(btn => {
      btn.onclick = async () => {
        if (!window.confirm('Delete this enquiry permanently?')) return;
        await api(`/api/admin/enquiries/${btn.getAttribute('data-enq-del')}`, { method: 'DELETE' });
        toast('Enquiry deleted.');
        renderShell();
      };
    });
    root.querySelectorAll('[data-enq-view]').forEach(btn => {
      btn.onclick = async () => {
        const en = (state._latestEnquiries || []).find(x => x.id === btn.getAttribute('data-enq-view'));
        if (!en) return;
        if (!en.is_read) {
          try { await api(`/api/admin/enquiries/${en.id}/status`, { method: 'PUT', body: { status: en.status === 'NEW' ? 'READ' : en.status } }); } catch {}
        }
        const wrap = document.getElementById('enqModalWrap');
        wrap.innerHTML = `
          <div style="position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:300;display:flex;align-items:center;justify-content:center;padding:16px;" id="enqModalBg">
            <div class="card" style="max-width:560px;width:100%;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                <h2 style="margin:0;">Enquiry ${esc(en.id)}</h2>
                <button class="btn btn-outline btn-sm" id="enqModalClose">Close ×</button>
              </div>
              <div class="calc-line"><span>Customer</span><strong>${esc(en.full_name)}</strong></div>
              <div class="calc-line"><span>Email</span><strong>${esc(en.email)}</strong></div>
              <div class="calc-line"><span>Phone</span><strong>${esc(en.phone || 'Not provided')}</strong></div>
              <div class="calc-line"><span>Subject</span><strong>${esc(en.subject)}</strong></div>
              <div class="calc-line"><span>Submitted (IST)</span><strong>${esc(en.created_at_ist)}</strong></div>
              <div class="alert alert-info" style="margin-top:12px;white-space:pre-wrap;">${esc(en.message)}</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
                <a class="btn btn-primary btn-sm" href="mailto:${esc(en.email)}?subject=${encodeURIComponent(`Re: ${en.subject}`)}">Reply via Email</a>
                ${en.phone ? `<a class="btn btn-outline btn-sm" href="tel:${esc(String(en.phone).replace(/\s+/g, ''))}">Call Customer</a>` : ''}
                <button class="btn btn-success btn-sm" id="enqResolveBtn">Mark as Resolved</button>
              </div>
            </div>
          </div>
        `;
        document.getElementById('enqResolveBtn').onclick = async () => {
          await api(`/api/admin/enquiries/${en.id}/status`, { method: 'PUT', body: { status: 'RESOLVED' } });
          toast('Enquiry marked Resolved.');
          renderShell();
        };
        document.getElementById('enqModalClose').onclick = () => { wrap.innerHTML = ''; renderShell(); };
        document.getElementById('enqModalBg').onclick = (e) => { if (e.target.id === 'enqModalBg') { wrap.innerHTML = ''; renderShell(); } };
      };
    });

    // Email Management bindings
    const ef = document.getElementById('emlFilterBtn');
    if (ef) ef.onclick = () => { state.emailQ = document.getElementById('emlSearch').value; state.emailType = document.getElementById('emlType').value; state.emailConsent = document.getElementById('emlConsent').value; renderShell(); };
    root.querySelectorAll('[data-eml-toggle]').forEach(btn => {
      btn.onclick = async () => {
        const [id, unsub] = btn.getAttribute('data-eml-toggle').split('|');
        await api(`/api/admin/emails/${id}/consent`, { method: 'PUT', body: { unsubscribed: unsub === '1', marketingConsent: unsub !== '1' } });
        toast(unsub === '1' ? 'Marked unsubscribed.' : 'Consent restored.');
        renderShell();
      };
    });
    root.querySelectorAll('[data-eml-del]').forEach(btn => {
      btn.onclick = async () => {
        if (!window.confirm('Delete this email record permanently?')) return;
        await api(`/api/admin/emails/${btn.getAttribute('data-eml-del')}`, { method: 'DELETE' });
        toast('Email deleted.');
        renderShell();
      };
    });
    const ca = document.getElementById('campAllForm');
    if (ca) ca.onsubmit = async (e) => {
      e.preventDefault();
      const resp = await api('/api/admin/campaigns/send', { method: 'POST', body: { subject: document.getElementById('campSubj').value, body: document.getElementById('campBody').value, targetScope: 'ALL_OPTED_IN' } });
      toast(`Campaign sent to ${resp.recipientsCount} opted-in recipient(s) via ${resp.provider}.`);
      renderShell();
    };

    // Subscriber Management bindings
    const subF = document.getElementById('subFilterBtn');
    if (subF) subF.onclick = () => { state.subQ = document.getElementById('subSearch').value; state.subStatus = document.getElementById('subStatusSel').value; renderShell(); };
    root.querySelectorAll('[data-sub-toggle]').forEach(btn => {
      btn.onclick = async () => {
        const [id, status] = btn.getAttribute('data-sub-toggle').split('|');
        await api(`/api/admin/subscribers/${id}/status`, { method: 'PUT', body: { status } });
        toast(`Subscriber set to ${status}.`);
        renderShell();
      };
    });
    root.querySelectorAll('[data-sub-del]').forEach(btn => {
      btn.onclick = async () => {
        if (!window.confirm('Delete this subscriber permanently?')) return;
        await api(`/api/admin/subscribers/${btn.getAttribute('data-sub-del')}`, { method: 'DELETE' });
        toast('Subscriber deleted.');
        renderShell();
      };
    });
    const cs = document.getElementById('campSubForm');
    if (cs) cs.onsubmit = async (e) => {
      e.preventDefault();
      const resp = await api('/api/admin/campaigns/send', { method: 'POST', body: { subject: document.getElementById('subCampSubj').value, body: document.getElementById('subCampBody').value, targetScope: 'SUBSCRIBERS' } });
      toast(`Newsletter sent to ${resp.recipientsCount} active subscriber(s) via ${resp.provider}.`);
      renderShell();
    };
  }

  (async function boot() {
    // Mandatory re-login when opening in a new tab/window or after browser close
    let tabActive = false;
    try { tabActive = sessionStorage.getItem(TAB_FLAG) === '1'; } catch {}
    if (!tabActive) {
      await forceLogoutToLogin();
      return;
    }
    try {
      const res = await fetch('/api/admin/session', { credentials: 'same-origin' });
      const data = await res.json();
      if (data.authenticated && data.user && data.user.role === 'SUPER_ADMIN') {
        state.admin = data.user;
        startHeartbeat();
        return renderShell();
      }
    } catch {}
    await forceLogoutToLogin();
  })();
})();

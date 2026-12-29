/* ==========================================================================
   KAYSTA.com — Dynamic Public Property Detail Page (`/:citySlug/:slug`)
   Complete 3-step booking flow:
     1. Hotel Details + Live Booking Section (Dates, Days/Nights, Steppers, Reserve)
     2. Customer Information – Main Guest ("Enter your details" + Summary + Continue)
     3. Booking Confirmation ("Your stay is confirmed" + Print/Download/Directions)
   Strictly displays public Customer Care phone & optional business email ONLY.
   ========================================================================== */
(function () {
  'use strict';

  const root = document.getElementById('propertyRoot');
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtMoney = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

  const state = {
    property: null,
    user: null,
    view: 'details', // 'details' | 'guest' | 'confirmation'
    draft: {
      roomId: '',
      checkIn: todayPlus(2),
      checkOut: todayPlus(4),
      adults: 1,
      children: 0,
      roomsCount: 1,
    },
    confirmation: null,
    idempotencyKey: '',
  };

  function openLightbox(src, alt) {
    const lb = document.createElement('div');
    lb.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.92);z-index:500;display:flex;align-items:center;justify-content:center;padding:24px;cursor:zoom-out;';
    lb.innerHTML = `<img src="${esc(src)}" alt="${esc(alt)}" style="max-width:95vw;max-height:92vh;object-fit:contain;border-radius:8px;border:1px solid rgba(255,196,0,0.4);" /><button type="button" aria-label="Close" style="position:fixed;top:18px;right:24px;background:#111;color:#ffc400;border:1px solid #ffc400;border-radius:50%;width:40px;height:40px;font-size:22px;cursor:pointer;">×</button>`;
    const close = () => lb.remove();
    lb.onclick = close;
    document.body.appendChild(lb);
  }

  function showAuthRequiredModal(onSuccess) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.78);z-index:450;display:flex;align-items:center;justify-content:center;padding:16px;';
    let mode = 'signin';
    const render = () => {
      wrap.innerHTML = `
        <div class="card" style="max-width:440px;width:100%;position:relative;">
          <button type="button" id="paClose" style="position:absolute;top:14px;right:14px;font-size:20px;color:var(--p-yellow);cursor:pointer;">×</button>
          <h2 style="margin-bottom:6px;">${mode === 'register' ? 'Create Customer Account' : 'Sign in to Continue Booking'}</h2>
          <p style="font-size:13px;color:var(--p-muted);margin-bottom:14px;">Customer login is required so your reservation is saved in My Bookings.</p>
          <div id="paErr"></div>
          <form id="paForm">
            ${mode === 'register' ? `
              <div class="form-group"><label>Full Name *</label><input class="form-control" id="paName" required placeholder="e.g. Aarav Sharma" /></div>
              <div class="form-group"><label>Mobile Number *</label><div class="phone-group"><select class="form-control" id="paCode"><option value="+91">IN +91</option><option value="+1">US +1</option><option value="+44">UK +44</option></select><input class="form-control" type="tel" id="paPhone" required placeholder="98765 43210" /></div></div>
            ` : ''}
            <div class="form-group"><label>${mode === 'register' ? 'Email Address *' : 'Email or Phone *'}</label><input class="form-control" type="${mode === 'register' ? 'email' : 'text'}" id="paId" required placeholder="you@example.com" /></div>
            <div class="form-group"><label>Password *</label><input class="form-control" type="password" id="paPw" required ${mode === 'register' ? 'minlength="8"' : ''} placeholder="••••••••" /></div>
            <button type="submit" class="btn btn-primary btn-full" id="paSubmit">${mode === 'register' ? 'Create Account & Continue' : 'Sign In & Continue'}</button>
          </form>
          <p style="text-align:center;margin-top:12px;font-size:13px;color:var(--p-muted);">
            ${mode === 'register' ? 'Already have an account?' : 'New to KAYSTA.com?'}
            <button type="button" id="paSwitch" style="color:var(--p-yellow);font-weight:700;cursor:pointer;">${mode === 'register' ? 'Sign in' : 'Create account'}</button>
          </p>
        </div>
      `;
      wrap.querySelector('#paClose').onclick = () => wrap.remove();
      wrap.querySelector('#paSwitch').onclick = () => { mode = mode === 'register' ? 'signin' : 'register'; render(); };
      wrap.querySelector('#paForm').onsubmit = async (e) => {
        e.preventDefault();
        const btn = wrap.querySelector('#paSubmit');
        btn.disabled = true;
        try {
          const url = mode === 'register' ? '/api/auth/register-customer' : '/api/auth/login';
          const body = mode === 'register'
            ? { fullName: wrap.querySelector('#paName').value.trim(), phoneCode: wrap.querySelector('#paCode').value, phone: wrap.querySelector('#paPhone').value.trim(), email: wrap.querySelector('#paId').value.trim(), password: wrap.querySelector('#paPw').value }
            : { identifier: wrap.querySelector('#paId').value.trim(), password: wrap.querySelector('#paPw').value };
          const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Authentication failed.');
          state.user = data.user;
          wrap.remove();
          if (typeof onSuccess === 'function') onSuccess();
        } catch (err) {
          wrap.querySelector('#paErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
          btn.disabled = false;
        }
      };
    };
    render();
    document.body.appendChild(wrap);
  }

  function todayPlus(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function calcNights(checkIn, checkOut) {
    const a = new Date(`${checkIn}T00:00:00Z`);
    const b = new Date(`${checkOut}T00:00:00Z`);
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b <= a) return 0;
    return Math.round((b - a) / 86400_000);
  }

  function getSelectedRoom(p) {
    return (p.rooms || []).find(r => r.id === state.draft.roomId) || (p.rooms || [])[0] || null;
  }

  function computeQuote(p) {
    const pr = p.pricing || {};
    const room = getSelectedRoom(p);
    const nights = calcNights(state.draft.checkIn, state.draft.checkOut);
    const totalDays = nights > 0 ? nights + 1 : 0;
    const unitNight = (room && room.base_price && Number(room.base_price) > 0)
      ? Number(room.base_price)
      : Number(pr.base_price || 0);
    const baseAmount = Math.round(unitNight * nights * state.draft.roomsCount * 100) / 100;
    const promoPct = pr.promo_active ? Number(pr.promo_discount_pct || 20) : 0;
    const discountAmount = pr.promo_active ? Math.round(baseAmount * (promoPct / 100) * 100) / 100 : 0;
    const taxable = Math.max(0, baseAmount - discountAmount);
    const taxRate = Number(pr.tax_rate ?? 12);
    const taxAmount = Math.round(taxable * (taxRate / 100) * 100) / 100;
    const totalAmount = Math.round((taxable + taxAmount) * 100) / 100;
    const maxGuestsPerRoom = Math.max(1, Number(room?.max_guests) || 2);
    const maxCapacity = maxGuestsPerRoom * state.draft.roomsCount;
    const totalGuests = state.draft.adults + state.draft.children;
    const maxRoomsAvail = Math.max(1, Number(room?.quantity) || 1);
    return {
      room, nights, totalDays, unitNight, baseAmount, promoActive: !!pr.promo_active,
      promoPct, discountAmount, taxRate, taxAmount, totalAmount,
      maxGuestsPerRoom, maxCapacity, totalGuests, maxRoomsAvail,
      capacityOk: totalGuests <= maxCapacity,
    };
  }

  function contactPropertyHtml(p) {
    const care = p.verification?.customer_care_phone || '';
    const bizEmail = p.verification?.public_business_email || '';
    if (!care && !bizEmail) return '';
    return `
      <div class="card no-print" style="margin-top:18px;">
        <h2 style="font-size:20px;margin-bottom:6px;">Contact property</h2>
        <p style="color:var(--p-muted);font-size:13.5px;">Got a question or need to arrange something for your stay?</p>
        <div class="contact-prop-box">
          ${bizEmail ? `
            <div class="contact-prop-tile">
              <strong>Email property</strong>
              <span style="font-size:12.5px;color:var(--p-muted);">Send a message to the property, they'll respond as soon as possible.</span>
              <a href="mailto:${esc(bizEmail)}?subject=${encodeURIComponent(`Enquiry regarding ${p.name}`)}" class="btn btn-outline btn-sm" style="align-self:flex-start;">Send an email</a>
            </div>
          ` : ''}
          ${care ? `
            <div class="contact-prop-tile">
              <strong>Other options</strong>
              <span style="font-size:12.5px;color:var(--p-muted);">Speak directly with the property's front desk / customer care team.</span>
              <a href="tel:${esc(care.replace(/\s+/g, ''))}" class="btn btn-success btn-sm" style="align-self:flex-start;">Call ${esc(care)}</a>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  function toast(msg) {
    const el = document.getElementById('pubToast');
    if (!el) return;
    el.innerHTML = `<div class="p-toast">${esc(msg)}</div>`;
    setTimeout(() => { if (el.firstChild) el.innerHTML = ''; }, 3200);
  }

  async function load() {
    const parts = window.location.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
      root.innerHTML = `<div class="card"><h1>Property not found</h1><p style="margin-top:8px;"><a href="/" class="btn btn-primary">Return home</a></p></div>`;
      return;
    }
    try {
      const res = await fetch(`/api/public/property/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Property not found');
      state.property = data.property;
      state.draft.roomId = (data.property.rooms || [])[0]?.id || '';
      try {
        const meRes = await fetch('/api/auth/me', { credentials: 'same-origin' });
        const me = await meRes.json();
        state.user = me.authenticated ? me.user : null;
      } catch {}

      // Support reloading confirmation page directly via ?booking=...&pin=...
      const params = new URLSearchParams(window.location.search);
      const bkId = params.get('booking');
      const bkPin = params.get('pin');
      if (bkId && bkPin) {
        const bkRes = await fetch(`/api/public/bookings/${encodeURIComponent(bkId)}?pin=${encodeURIComponent(bkPin)}`);
        if (bkRes.ok) {
          const bkData = await bkRes.json();
          state.confirmation = bkData.booking;
          state.view = 'confirmation';
          renderConfirmation();
          return;
        }
      }
      renderDetails();
    } catch (err) {
      root.innerHTML = `<div class="card" style="text-align:center;padding:44px;"><h1>Property unavailable</h1><p style="color:var(--p-muted);margin:8px 0 18px;">${esc(err.message)}</p><a href="/" class="btn btn-primary">Explore KAYSTA.com</a></div>`;
    }
  }

  /* ------------------------------------------------------------------------
     VIEW 1: HOTEL DETAILS & LIVE BOOKING SECTION
     ------------------------------------------------------------------------ */
  function renderDetails() {
    const p = state.property;
    const addr = p.address || {};
    const pr = p.pricing || {};
    const sv = p.services || {};
    const hr = p.houseRules || {};
    const photos = (p.photos || []).slice(0, 5);
    const care = p.verification?.customer_care_phone || '';
    const q = computeQuote(p);

    root.innerHTML = `
      <div style="font-size:13px;color:var(--p-muted);margin-bottom:8px;">
        <a href="/" style="color:var(--p-yellow);">Home</a> › ${esc(addr.city || '')} › <strong>${esc(p.name)}</strong>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;">
        <div>
          <span class="badge badge-approved">${esc(p.property_type)}</span>
          ${p.is_available === 0
            ? `<span style="margin-left:8px;font-size:13px;font-weight:800;color:#ff4d4f;">NOT AVAILABLE</span>`
            : `<span style="margin-left:8px;font-size:13px;font-weight:800;color:#3ddc84;">AVAILABLE</span>`}
          ${pr.promo_active ? `<span class="badge badge-pending" style="margin-left:6px;">20% Launch Offer</span>` : ''}
          <h1 style="font-size:30px;font-weight:800;margin-top:6px;">${esc(p.name)}</h1>
          <p style="color:var(--p-muted);margin-top:4px;">📍 ${esc(addr.full_address)}, ${esc(addr.city)}, ${esc(addr.state)} – ${esc(addr.pincode)}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${addr.maps_url ? `<a href="${esc(addr.maps_url)}" target="_blank" rel="noopener" class="btn btn-outline">Get Directions ↗</a>` : ''}
          ${care ? `<a href="tel:${esc(care.replace(/\s+/g, ''))}" class="btn btn-success">Call Now (${esc(care)})</a>` : ''}
        </div>
      </div>

      ${photos.length ? `
        <div class="pub-mosaic">
          ${photos.map(ph => `<img src="${esc(ph.file_path)}" alt="${esc(p.name)}" data-lightbox="${esc(ph.file_path)}" style="cursor:zoom-in;" />`).join('')}
        </div>
      ` : ''}

      <div class="pub-grid">
        <div>
          <div class="card" style="margin-bottom:18px;">
            <h2 style="font-size:20px;margin-bottom:8px;">About ${esc(p.name)}</h2>
            <p style="line-height:1.65;color:var(--p-muted);">${esc(p.description || 'Welcome to our verified property on KAYSTA.com.')}</p>
          </div>

          <div class="card" style="margin-bottom:18px;">
            <h2 style="font-size:20px;margin-bottom:10px;">Rooms &amp; Bed Configuration</h2>
            <div class="data-table-wrap" style="box-shadow:none;">
              <table class="data-table" style="min-width:100%;">
                <thead><tr><th>Space / Room</th><th>Beds</th><th>Max Guests</th><th>Available</th><th>Rate / Night</th></tr></thead>
                <tbody>
                  ${(p.rooms || []).map(r => `
                    <tr>
                      <td><strong>${esc(r.space_name)}</strong></td>
                      <td>${Object.entries(r.beds || {}).map(([k, v]) => `${v} ${k.replace('_', ' ')}`).join(', ') || 'Standard setup'}</td>
                      <td>${r.max_guests || 2} guests</td>
                      <td>${r.quantity || 1}</td>
                      <td><strong>${fmtMoney((r.base_price && Number(r.base_price) > 0) ? r.base_price : pr.base_price)}</strong></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card" style="margin-bottom:18px;">
            <h2 style="font-size:20px;margin-bottom:8px;">Facilities &amp; Services</h2>
            <div class="pub-chips">
              ${(p.facilities || []).map(f => `<span class="pub-chip">✓ ${esc(f.facility_key)}</span>`).join('')}
              ${sv.breakfast_served ? `<span class="pub-chip">Breakfast available</span>` : ''}
              ${sv.parking_type === 'free' ? `<span class="pub-chip">Free parking</span>` : sv.parking_type === 'paid' ? `<span class="pub-chip">Paid parking (${fmtMoney(sv.parking_charge)}/day)</span>` : ''}
            </div>
          </div>

          <div class="card">
            <h2 style="font-size:20px;margin-bottom:8px;">House Rules</h2>
            <div class="calc-line"><span>Check-in</span><strong>From ${esc(hr.check_in_time || '14:00')}</strong></div>
            <div class="calc-line"><span>Check-out</span><strong>Until ${esc(hr.check_out_time || '11:00')}</strong></div>
            <div class="calc-line"><span>Smoking</span><strong>${hr.smoking_allowed ? 'Allowed' : 'Not allowed'}</strong></div>
            <div class="calc-line"><span>Parties / Events</span><strong>${hr.parties_allowed ? 'Allowed' : 'Not allowed'}</strong></div>
            <div class="calc-line"><span>Pets</span><strong>${esc(hr.pets_allowed || 'no')}</strong></div>
            ${care ? `<div class="calc-line"><span>Customer Care</span><strong><a href="tel:${esc(care.replace(/\s+/g, ''))}" style="color:var(--p-yellow);">${esc(care)}</a></strong></div>` : ''}
          </div>

          ${contactPropertyHtml(p)}
        </div>

        <!-- Sticky Reservation Calculator -->
        <aside class="card" style="position:sticky;top:84px;">
          <div style="margin-bottom:8px;">
            ${p.is_available === 0
              ? `<div style="font-size:14px;font-weight:800;color:#ff4d4f;margin-bottom:6px;padding:6px 10px;border:1px solid #ff4d4f;border-radius:6px;background:rgba(255,77,79,0.12);text-align:center;">NOT AVAILABLE — Currently not accepting new bookings</div>`
              : `<div style="font-size:12.5px;font-weight:800;color:#3ddc84;margin-bottom:4px;">● AVAILABLE</div>`}
          </div>
          <div style="margin-bottom:12px;">
            ${q.promoActive ? `<span style="color:var(--p-red);text-decoration:line-through;font-size:14px;margin-right:6px;">${fmtMoney(q.unitNight)}</span>` : ''}
            <strong id="hdrNightRate" style="font-size:26px;color:var(--p-yellow);">${fmtMoney(q.promoActive ? Math.round(q.unitNight * (1 - q.promoPct / 100) * 100) / 100 : q.unitNight)}</strong>
            <span style="color:var(--p-muted);font-size:13px;"> / night + ${q.taxRate}% tax</span>
          </div>

          <div id="bkErr"></div>

          <div class="form-row-2">
            <div class="form-group">
              <label>Check-in</label>
              <input class="form-control" type="date" id="bkIn" min="${todayPlus(0)}" value="${esc(state.draft.checkIn)}" />
            </div>
            <div class="form-group">
              <label>Check-out</label>
              <input class="form-control" type="date" id="bkOut" min="${todayPlus(1)}" value="${esc(state.draft.checkOut)}" />
            </div>
          </div>

          <div id="durationBadgeWrap"></div>

          <div class="form-group">
            <label>Select room</label>
            <select class="form-control" id="bkRoom">
              ${(p.rooms || []).map(r => `<option value="${esc(r.id)}" ${r.id === state.draft.roomId ? 'selected' : ''}>${esc(r.space_name)} (up to ${r.max_guests || 2} guests)</option>`).join('')}
            </select>
          </div>

          <div style="border:1px solid rgba(255,196,0,0.28);border-radius:8px;padding:6px 12px;margin-bottom:14px;background:#161616;">
            <div class="bk-stepper-row">
              <div><strong>Adults</strong><div style="font-size:11px;color:var(--p-muted);">Minimum 1</div></div>
              <div class="bk-stepper">
                <button type="button" id="adultsMinus">−</button>
                <span id="adultsVal">${state.draft.adults}</span>
                <button type="button" id="adultsPlus">+</button>
              </div>
            </div>
            <div class="bk-stepper-row">
              <div><strong>Children</strong><div style="font-size:11px;color:var(--p-muted);">Ages 0–17</div></div>
              <div class="bk-stepper">
                <button type="button" id="childMinus">−</button>
                <span id="childVal">${state.draft.children}</span>
                <button type="button" id="childPlus">+</button>
              </div>
            </div>
            <div class="bk-stepper-row">
              <div><strong>Rooms</strong><div style="font-size:11px;color:var(--p-muted);" id="roomsHint">Max ${q.maxRoomsAvail} available</div></div>
              <div class="bk-stepper">
                <button type="button" id="roomsMinus">−</button>
                <span id="roomsVal">${state.draft.roomsCount}</span>
                <button type="button" id="roomsPlus">+</button>
              </div>
            </div>
          </div>

          <div class="calc-box" id="quoteBox" style="margin-top:0;margin-bottom:14px;"></div>

          <button type="button" class="btn btn-primary btn-full btn-lg" id="reserveBtn">Reserve</button>
          <div class="form-hint" style="text-align:center;margin-top:8px;">✓ Real-time availability check · Pay at property</div>
        </aside>
      </div>
    `;

    function refreshQuoteUI() {
      const nq = computeQuote(p);
      const effNight = nq.promoActive ? Math.round(nq.unitNight * (1 - nq.promoPct / 100) * 100) / 100 : nq.unitNight;
      document.getElementById('hdrNightRate').textContent = fmtMoney(effNight);
      document.getElementById('adultsVal').textContent = state.draft.adults;
      document.getElementById('childVal').textContent = state.draft.children;
      document.getElementById('roomsVal').textContent = state.draft.roomsCount;
      document.getElementById('adultsMinus').disabled = state.draft.adults <= 1;
      document.getElementById('childMinus').disabled = state.draft.children <= 0;
      document.getElementById('roomsMinus').disabled = state.draft.roomsCount <= 1;
      document.getElementById('roomsPlus').disabled = state.draft.roomsCount >= nq.maxRoomsAvail;
      document.getElementById('roomsHint').textContent = `Max ${nq.maxRoomsAvail} available (${nq.maxGuestsPerRoom} guests/room)`;

      document.getElementById('durationBadgeWrap').innerHTML = nq.nights > 0
        ? `<div class="bk-duration-pill">${nq.totalDays} Days · ${nq.nights} Night${nq.nights === 1 ? '' : 's'}</div>`
        : `<div class="alert alert-error" style="padding:8px 10px;font-size:12px;">Check-out must be after check-in date.</div>`;

      document.getElementById('quoteBox').innerHTML = `
        <div class="calc-line"><span>Price per night</span><strong>${fmtMoney(nq.unitNight)}</strong></div>
        <div class="calc-line"><span>${nq.nights} night(s) × ${state.draft.roomsCount} room(s)</span><strong>${fmtMoney(nq.baseAmount)}</strong></div>
        ${nq.promoActive ? `<div class="calc-line" style="color:var(--p-green);"><span>Launch discount (${nq.promoPct}%)</span><strong>− ${fmtMoney(nq.discountAmount)}</strong></div>` : ''}
        <div class="calc-line"><span>Taxes &amp; fees (${nq.taxRate}%)</span><strong>${fmtMoney(nq.taxAmount)}</strong></div>
        <div class="calc-line total"><span>Total Amount</span><span style="color:var(--p-yellow);">${fmtMoney(nq.totalAmount)}</span></div>
      `;

      const errBox = document.getElementById('bkErr');
      const resBtn = document.getElementById('reserveBtn');
      if (p.is_available === 0) {
        errBox.innerHTML = '';
        resBtn.disabled = true;
        resBtn.textContent = 'Not Available';
      } else if (nq.nights <= 0) {
        errBox.innerHTML = '';
        resBtn.disabled = true;
        resBtn.textContent = 'Reserve';
      } else if (!nq.capacityOk) {
        errBox.innerHTML = `<div class="alert alert-error" style="padding:8px 10px;font-size:12.5px;">${nq.totalGuests} guests exceed the capacity (${nq.maxCapacity}) of ${state.draft.roomsCount} room(s). Increase rooms or reduce guests.</div>`;
        resBtn.disabled = true;
        resBtn.textContent = 'Reserve';
      } else {
        errBox.innerHTML = '';
        resBtn.disabled = false;
        resBtn.textContent = 'Reserve';
      }
    }

    document.getElementById('bkIn').onchange = (e) => { state.draft.checkIn = e.target.value; refreshQuoteUI(); };
    document.getElementById('bkOut').onchange = (e) => { state.draft.checkOut = e.target.value; refreshQuoteUI(); };
    document.getElementById('bkRoom').onchange = (e) => {
      state.draft.roomId = e.target.value;
      const rm = getSelectedRoom(p);
      if (state.draft.roomsCount > (Number(rm?.quantity) || 1)) state.draft.roomsCount = Math.max(1, Number(rm?.quantity) || 1);
      refreshQuoteUI();
    };
    document.getElementById('adultsMinus').onclick = () => { state.draft.adults = Math.max(1, state.draft.adults - 1); refreshQuoteUI(); };
    document.getElementById('adultsPlus').onclick = () => { state.draft.adults = Math.min(40, state.draft.adults + 1); refreshQuoteUI(); };
    document.getElementById('childMinus').onclick = () => { state.draft.children = Math.max(0, state.draft.children - 1); refreshQuoteUI(); };
    document.getElementById('childPlus').onclick = () => { state.draft.children = Math.min(20, state.draft.children + 1); refreshQuoteUI(); };
    document.getElementById('roomsMinus').onclick = () => { state.draft.roomsCount = Math.max(1, state.draft.roomsCount - 1); refreshQuoteUI(); };
    document.getElementById('roomsPlus').onclick = () => {
      const rm = getSelectedRoom(p);
      state.draft.roomsCount = Math.min(Math.max(1, Number(rm?.quantity) || 1), state.draft.roomsCount + 1);
      refreshQuoteUI();
    };

    document.getElementById('reserveBtn').onclick = () => {
      if (p.is_available === 0) return;
      const nq = computeQuote(p);
      if (nq.nights <= 0 || !nq.capacityOk) return;
      const proceed = () => {
        state.idempotencyKey = `bk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        state.view = 'guest';
        window.scrollTo({ top: 0, behavior: 'smooth' });
        renderGuestDetails();
      };
      if (!state.user) {
        showAuthRequiredModal(proceed);
        return;
      }
      proceed();
    };

    root.querySelectorAll('[data-lightbox]').forEach(img => {
      img.onclick = () => openLightbox(img.getAttribute('data-lightbox'), p.name);
    });

    refreshQuoteUI();
  }

  /* ------------------------------------------------------------------------
     VIEW 2: CUSTOMER INFORMATION – MAIN GUEST ("Enter your details")
     ------------------------------------------------------------------------ */
  function renderGuestDetails() {
    const p = state.property;
    const addr = p.address || {};
    const q = computeQuote(p);

    root.innerHTML = `
      <div style="margin-bottom:14px;">
        <button type="button" class="btn btn-outline btn-sm" id="backToPropBtn">← Back to ${esc(p.name)}</button>
      </div>
      <div class="pub-grid">
        <div class="card">
          <h1 class="card-title">Enter your details</h1>
          <p class="card-subtitle">Main guest information required to confirm your reservation at <strong>${esc(p.name)}</strong>.</p>
          <div id="guestErr"></div>
          <form id="guestForm">
            <div class="form-group">
              <label>Full name *</label>
              <input class="form-control" id="gFullName" required value="${esc(state.user ? `${state.user.firstName || ''} ${state.user.lastName || ''}`.trim() : '')}" placeholder="e.g. Aarav Sharma" />
            </div>
            <div class="form-group">
              <label>Phone number with country code *</label>
              <div class="phone-group">
                <select class="form-control" id="gCode">
                  <option value="+91">IN +91</option>
                  <option value="+1">US +1</option>
                  <option value="+44">UK +44</option>
                  <option value="+971">AE +971</option>
                  <option value="+65">SG +65</option>
                  <option value="+61">AU +61</option>
                </select>
                <input class="form-control" type="tel" id="gPhone" required value="${esc(state.user?.phone ? String(state.user.phone).replace(/^\+\d{1,3}/, '') : '')}" placeholder="98765 43210" />
              </div>
              <div class="form-hint">Used for booking confirmation &amp; hotel arrival coordination.</div>
            </div>
            <div class="form-group">
              <label>Email address (Optional)</label>
              <input class="form-control" type="email" id="gEmail" value="${esc(state.user?.email || '')}" placeholder="you@example.com (for email confirmation)" />
            </div>
            <div class="form-row-2">
              <div class="form-group">
                <label>City *</label>
                <input class="form-control" id="gCity" required placeholder="e.g. Mumbai" />
              </div>
              <div class="form-group">
                <label>Country *</label>
                <input class="form-control" id="gCountry" required value="India" placeholder="India" />
              </div>
            </div>
            <div class="form-group">
              <label>Special requests / Message (Optional)</label>
              <textarea class="form-control" id="gMsg" rows="3" placeholder="Early check-in request, bedding preference, arrival time..."></textarea>
            </div>
            <div class="wizard-nav">
              <button type="button" class="btn btn-outline" id="guestBackBtn">← Back</button>
              <button type="submit" class="btn btn-primary btn-lg" id="guestContinueBtn">Continue →</button>
            </div>
          </form>
        </div>

        <aside class="card" style="position:sticky;top:84px;">
          <h3 style="margin-bottom:10px;color:var(--p-yellow);">Your booking summary</h3>
          ${p.cover_photo ? `<img src="${esc(p.cover_photo)}" alt="${esc(p.name)}" class="conf-cover" style="height:150px;" />` : ''}
          <strong style="font-size:17px;">${esc(p.name)}</strong>
          <p style="font-size:12.5px;color:var(--p-muted);margin:4px 0 12px;">📍 ${esc(addr.city || '')}, ${esc(addr.state || '')}</p>
          <div class="calc-box" style="margin-top:0;">
            <div class="calc-line"><span>Room</span><strong>${esc(q.room?.space_name || '')}</strong></div>
            <div class="calc-line"><span>Check-in</span><strong>${esc(state.draft.checkIn)}</strong></div>
            <div class="calc-line"><span>Check-out</span><strong>${esc(state.draft.checkOut)}</strong></div>
            <div class="calc-line"><span>Stay duration</span><strong>${q.totalDays} Days / ${q.nights} Nights</strong></div>
            <div class="calc-line"><span>Guests &amp; rooms</span><strong>${state.draft.adults} Adult, ${state.draft.children} Child · ${state.draft.roomsCount} Room</strong></div>
            <div class="calc-line"><span>Price/night</span><strong>${fmtMoney(q.unitNight)}</strong></div>
            ${q.promoActive ? `<div class="calc-line" style="color:var(--p-green);"><span>Discount (${q.promoPct}%)</span><strong>− ${fmtMoney(q.discountAmount)}</strong></div>` : ''}
            <div class="calc-line"><span>Taxes (${q.taxRate}%)</span><strong>${fmtMoney(q.taxAmount)}</strong></div>
            <div class="calc-line total"><span>Total Amount</span><span style="color:var(--p-yellow);">${fmtMoney(q.totalAmount)}</span></div>
          </div>
          <p style="font-size:12px;color:var(--p-muted);margin-top:10px;">Payment status: <strong>Pay at Property</strong> (confirmed after database reservation).</p>
        </aside>
      </div>
    `;

    const goBack = () => { state.view = 'details'; renderDetails(); };
    document.getElementById('backToPropBtn').onclick = goBack;
    document.getElementById('guestBackBtn').onclick = goBack;

    document.getElementById('guestForm').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('guestContinueBtn');
      const errEl = document.getElementById('guestErr');
      btn.disabled = true;
      btn.textContent = 'Confirming booking...';
      errEl.innerHTML = '';

      try {
        const res = await fetch('/api/public/bookings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': state.idempotencyKey },
          body: JSON.stringify({
            propertyId: p.id,
            roomId: q.room?.id,
            checkIn: state.draft.checkIn,
            checkOut: state.draft.checkOut,
            adults: state.draft.adults,
            children: state.draft.children,
            roomsCount: state.draft.roomsCount,
            fullName: document.getElementById('gFullName').value.trim(),
            phoneCode: document.getElementById('gCode').value,
            phone: document.getElementById('gPhone').value.trim(),
            email: document.getElementById('gEmail').value.trim(),
            city: document.getElementById('gCity').value.trim(),
            country: document.getElementById('gCountry').value.trim(),
            specialRequests: document.getElementById('gMsg').value.trim(),
            idempotencyKey: state.idempotencyKey,
          }),
        });
        const data = await res.json();
        if (res.status === 401 && data.authRequired) {
          btn.disabled = false;
          btn.textContent = 'Continue →';
          showAuthRequiredModal(() => document.getElementById('guestForm').requestSubmit());
          return;
        }
        if (!res.ok) throw new Error(data.error || 'Booking could not be completed.');
        state.confirmation = data.booking;
        state.view = 'confirmation';
        const nextUrl = `${window.location.pathname}?booking=${encodeURIComponent(data.booking.bookingId)}&pin=${encodeURIComponent(data.booking.pinCode)}`;
        window.history.replaceState({}, '', nextUrl);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        renderConfirmation();
      } catch (err) {
        errEl.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
        btn.disabled = false;
        btn.textContent = 'Continue →';
      }
    };
  }

  /* ------------------------------------------------------------------------
     VIEW 3: BOOKING CONFIRMATION PAGE ("Your stay is confirmed")
     ------------------------------------------------------------------------ */
  function downloadConfirmation(b) {
    const lines = [
      'KAYSTA.com — BOOKING CONFIRMATION',
      '=================================',
      `Confirmation Number : ${b.bookingId}`,
      `Security PIN        : ${b.pinCode}`,
      `Booking Status      : ${b.status}`,
      `Payment Status      : ${b.paymentStatus}`,
      `Booked On (IST)     : ${b.createdAtIst}`,
      '',
      `Hotel / Property    : ${b.hotelName}`,
      `Address             : ${b.hotelAddress}`,
      `Room Type           : ${b.roomName}`,
      '',
      `Main Guest          : ${b.guestName}`,
      `Phone               : ${b.phone}`,
      b.email ? `Email               : ${b.email}` : null,
      `City / Country      : ${b.city}, ${b.country}`,
      '',
      `Check-in Date       : ${b.checkIn}`,
      `Check-out Date      : ${b.checkOut}`,
      `Duration            : ${b.totalDays} Days / ${b.nights} Nights`,
      `Guests & Rooms      : ${b.adults} Adult(s), ${b.children} Child(ren), ${b.roomsCount} Room(s)`,
      '',
      `Base Amount         : ₹${Number(b.baseAmount || 0).toLocaleString('en-IN')}`,
      b.discountAmount > 0 ? `Discount Applied    : -₹${Number(b.discountAmount).toLocaleString('en-IN')}` : null,
      `Taxes               : ₹${Number(b.taxAmount || 0).toLocaleString('en-IN')}`,
      `Total Amount        : ₹${Number(b.totalAmount || 0).toLocaleString('en-IN')}`,
      b.specialRequests ? `\nSpecial Requests    : ${b.specialRequests}` : null,
      b.customerCarePhone ? `\nProperty Care Phone : ${b.customerCarePhone}` : null,
    ].filter(Boolean).join('\n');

    const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KAYSTA-Booking-${b.bookingId}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast('Booking confirmation downloaded!');
  }

  function renderConfirmation() {
    const b = state.confirmation;
    const p = state.property;

    root.innerHTML = `
      <div class="p-container-md" style="padding:0;">
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
            <div>
              <span class="badge badge-approved">✓ Confirmed</span>
              <h1 style="font-size:30px;font-weight:800;margin-top:8px;">Your stay is confirmed</h1>
              <p style="color:var(--p-muted);margin-top:4px;">Booked on <strong>${esc(b.createdAtIst)}</strong></p>
            </div>
            <div style="text-align:right;">
              <small style="color:var(--p-muted);display:block;">Confirmation Number</small>
              <strong style="font-size:22px;color:var(--p-yellow);">${esc(b.bookingId)}</strong>
              <div style="font-size:12px;color:var(--p-muted);">PIN: <strong>${esc(b.pinCode)}</strong></div>
            </div>
          </div>

          ${b.coverPhoto ? `<img src="${esc(b.coverPhoto)}" alt="${esc(b.hotelName)}" class="conf-cover" />` : ''}

          <h2 style="font-size:22px;">${esc(b.hotelName)}</h2>
          <p style="color:var(--p-muted);font-size:13.5px;margin-top:2px;">📍 ${esc(b.hotelAddress)}</p>

          <div class="conf-grid">
            <div class="conf-item"><small>Main guest name</small><strong>${esc(b.guestName)}</strong></div>
            <div class="conf-item"><small>Contact</small><strong>${esc(b.phone)}${b.email ? `<br/><small>${esc(b.email)}</small>` : ''}</strong></div>
            <div class="conf-item"><small>Check-in date</small><strong>${esc(b.checkIn)}</strong></div>
            <div class="conf-item"><small>Check-out date</small><strong>${esc(b.checkOut)}</strong></div>
            <div class="conf-item"><small>Total days &amp; nights</small><strong>${b.totalDays} Days · ${b.nights} Nights</strong></div>
            <div class="conf-item"><small>Guests &amp; rooms</small><strong>${b.adults} Adult(s), ${b.children} Child(ren) · ${b.roomsCount} Room(s)</strong></div>
            <div class="conf-item"><small>Room type</small><strong>${esc(b.roomName)}</strong></div>
            <div class="conf-item"><small>Total booking amount</small><strong style="color:var(--p-yellow);font-size:17px;">${fmtMoney(b.totalAmount)}</strong></div>
            <div class="conf-item"><small>Payment status</small><strong>${esc(String(b.paymentStatus || '').replace(/_/g, ' '))}</strong></div>
            <div class="conf-item"><small>Booking status</small><strong>${esc(b.status)}</strong></div>
            <div class="conf-item"><small>Guest city &amp; country</small><strong>${esc(b.city)}, ${esc(b.country)}</strong></div>
            <div class="conf-item"><small>Created date &amp; time (IST)</small><strong>${esc(b.createdAtIst)}</strong></div>
          </div>

          ${b.specialRequests ? `<div class="conf-item" style="margin-bottom:16px;"><small>Special requests / Message</small><strong>${esc(b.specialRequests)}</strong></div>` : ''}

          <div class="no-print" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;">
            <button type="button" class="btn btn-primary" id="dlConfBtn">Download Booking Confirmation</button>
            <button type="button" class="btn btn-outline" id="printConfBtn">Print Booking Confirmation</button>
            ${b.mapsUrl ? `<a href="${esc(b.mapsUrl)}" target="_blank" rel="noopener" class="btn btn-outline">Get Directions ↗</a>` : ''}
            <a href="/" class="btn btn-ghost-light">Back to Homepage</a>
          </div>
        </div>

        ${contactPropertyHtml(p)}
      </div>
    `;

    document.getElementById('dlConfBtn').onclick = () => {
      if (state.user) {
        window.location.href = `/api/bookings/${encodeURIComponent(b.bookingId)}/confirmation.pdf`;
        toast('Downloading KAYSTA Booking Confirmation PDF...');
      } else {
        downloadConfirmation(b);
      }
    };
    document.getElementById('printConfBtn').onclick = () => window.print();
  }

  load();
})();

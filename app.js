/* ==========================================================================
   KAYSTA — Interactive Application Logic
   Full Booking.com clone experience: search, date picker, guests stepper,
   currency/language switcher, filters, sorting, property modal, checkout,
   Genius sign-in, wishlists, bookings history & carousels.
   ========================================================================== */

(function () {
  'use strict';

  /* ------------------------------------------------------------------------
     STATE & PERSISTENCE
     ------------------------------------------------------------------------ */
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

  const loadLS = (key, fallback) => {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }
    catch { return fallback; }
  };
  const saveLS = (key, val) => {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  };

  const state = {
    vertical: 'stays',
    view: 'home', // 'home' | 'results' | 'vertical'
    currency: loadLS('kaysta_currency', 'INR'),
    language: loadLS('kaysta_lang', 'en-gb'),
    user: null,
    saved: loadLS('kaysta_saved', []),
    bookings: [],
    search: {
      query: '',
      checkIn: addDays(today, 2),
      checkOut: addDays(today, 4),
      adults: 2,
      children: 0,
      rooms: 1,
      pets: false,
      flexDays: 'exact',
      entireHomes: false,
    },
    calMonthOffset: 0,
    calSelectStep: 'start',
    activeVibe: 'beach',
    activeDestTab: 'Cities',
    filters: {
      maxPrice: 35000,
      types: [],
      stars: [],
      minScore: 0,
      freeCancel: false,
      breakfast: false,
      genius: false,
      dealsOnly: false,
    },
    sort: 'top',
  };

  /* ------------------------------------------------------------------------
     HELPERS
     ------------------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const formatMoney = (inrAmount) => {
    const cur = CURRENCIES[state.currency] || CURRENCIES.INR;
    const val = Math.round(inrAmount * cur.rate);
    const locale = cur.code === 'INR' ? 'en-IN' : 'en-US';
    return `${cur.symbol}${val.toLocaleString(locale)}`;
  };

  const formatDateShort = (d) => {
    if (!d) return '';
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  };

  const getNights = () => {
    if (!state.search.checkIn || !state.search.checkOut) return 2;
    const diff = Math.round((state.search.checkOut - state.search.checkIn) / (1000 * 60 * 60 * 24));
    return Math.max(1, diff);
  };

  const effectivePrice = (prop) => {
    const base = prop.price;
    if (state.user && prop.genius) return Math.round(base * 0.9);
    return base;
  };

  const starsHtml = (count) => '★'.repeat(count);

  const showToast = (msg) => {
    const root = $('#toastRoot');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    root.innerHTML = '';
    root.appendChild(el);
    setTimeout(() => { if (el.parentNode) el.remove(); }, 3200);
  };

  const heartSvg = (filled) => filled
    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`
    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;

  /* ------------------------------------------------------------------------
     HEADER / AUTH / COUNTS
     ------------------------------------------------------------------------ */
  function renderHeaderState() {
    $('#currencyLabel').textContent = state.currency;
    const langObj = LANGUAGES.find(l => l.code === state.language) || LANGUAGES[0];
    $('#languageFlag').textContent = langObj.flag;

    const savedBadge = $('#savedCountBadge');
    savedBadge.textContent = state.saved.length;
    savedBadge.classList.toggle('hidden', state.saved.length === 0);

    const bookBadge = $('#bookingsCountBadge');
    bookBadge.textContent = state.bookings.length;
    bookBadge.classList.toggle('hidden', state.bookings.length === 0);

    const authArea = $('#authArea');
    if (state.user) {
      const displayName = state.user.name || `${state.user.firstName || ''} ${state.user.lastName || ''}`.trim() || 'Traveller';
      state.user.name = displayName;
      const initials = displayName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
      authArea.innerHTML = `
        <button class="user-pill" id="userMenuBtn">
          <span class="user-avatar">${initials}</span>
          <span class="user-meta">
            <span class="user-name">${displayName}</span>
            <span class="user-level">Verified Account</span>
          </span>
        </button>
      `;
      $('#userMenuBtn').addEventListener('click', openAccountModal);

      $('#geniusBannerTitle').textContent = `Welcome back, ${displayName}!`;
      $('#geniusBannerDesc').textContent = 'Manage your confirmed bookings, download confirmations, and enjoy member savings.';
      $('#geniusBannerActions').innerHTML = `<button class="btn-primary" id="bannerViewBookings">View my bookings</button>`;
      $('#bannerViewBookings').addEventListener('click', openBookingsModal);
    } else {
      authArea.innerHTML = `
        <button class="btn-header-gold" id="registerBtn">Register</button>
        <button class="btn-header-solid" id="signInBtn">Sign in</button>
      `;
      $('#registerBtn').addEventListener('click', () => openAuthModal('register'));
      $('#signInBtn').addEventListener('click', () => openAuthModal('signin'));

      $('#geniusBannerTitle').textContent = 'Sign in, save money';
      $('#geniusBannerDesc').textContent = 'Save 10% or more at participating properties – just look for the golden Genius label.';
      $('#geniusBannerActions').innerHTML = `
        <button class="btn-primary" id="bannerSignInBtn">Sign in</button>
        <button class="btn-outline-primary" id="bannerRegisterBtn">Register</button>
      `;
      $('#bannerSignInBtn').addEventListener('click', () => openAuthModal('signin'));
      $('#bannerRegisterBtn').addEventListener('click', () => openAuthModal('register'));
    }
  }

  /* ------------------------------------------------------------------------
     SEARCH BAR POPOVERS (Destination, Calendar, Guests)
     ------------------------------------------------------------------------ */
  function closeAllPopovers() {
    $$('.search-popover').forEach(p => p.classList.add('hidden'));
    $$('.search-field').forEach(f => f.classList.remove('active'));
  }

  function updateSearchSummary() {
    const s = state.search;
    $('#dateSummary').textContent = (s.checkIn && s.checkOut)
      ? `${formatDateShort(s.checkIn)} — ${formatDateShort(s.checkOut)}`
      : 'Check-in date — Check-out date';
    const childTxt = s.children === 1 ? '1 child' : `${s.children} children`;
    const roomTxt = s.rooms === 1 ? '1 room' : `${s.rooms} rooms`;
    const adultTxt = s.adults === 1 ? '1 adult' : `${s.adults} adults`;
    $('#guestsSummary').textContent = `${adultTxt} · ${childTxt} · ${roomTxt}`;
    $('#destClearBtn').classList.toggle('hidden', !$('#destInput').value.trim());
  }

  function renderDestPopover(filterText = '') {
    const pop = $('#destPopover');
    const q = filterText.trim().toLowerCase();
    const matches = DESTINATIONS.filter(d =>
      !q || d.name.toLowerCase().includes(q) || d.country.toLowerCase().includes(q)
    ).slice(0, 7);

    pop.innerHTML = `
      <div class="dest-popover-title">${q ? 'Matching destinations' : 'Trending destinations'}</div>
      ${matches.length ? matches.map(d => `
        <button type="button" class="dest-option" data-pick-dest="${d.name}">
          <span class="dest-option-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
          </span>
          <span>
            <div class="dest-option-name">${d.name} ${d.flag}</div>
            <div class="dest-option-sub">${d.country} · ${d.properties}</div>
          </span>
        </button>
      `).join('') : `<div style="padding:12px 16px;color:var(--k-text-secondary);font-size:13px;">No exact city match — search to explore all KAYSTA stays.</div>`}
    `;

    $$('[data-pick-dest]', pop).forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const val = btn.getAttribute('data-pick-dest');
        $('#destInput').value = val;
        state.search.query = val;
        updateSearchSummary();
        closeAllPopovers();
      });
    });
  }

  function renderCalendarPopover() {
    const pop = $('#calendarPopover');
    const months = [0, 1].map(offset => {
      const mDate = new Date(today.getFullYear(), today.getMonth() + state.calMonthOffset + offset, 1);
      const year = mDate.getFullYear();
      const month = mDate.getMonth();
      const monthLabel = mDate.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
      const firstDay = (mDate.getDay() + 6) % 7; // Mon=0
      const daysInMonth = new Date(year, month + 1, 0).getDate();

      let cells = '';
      for (let i = 0; i < firstDay; i++) cells += `<span class="cal-day empty"></span>`;
      for (let d = 1; d <= daysInMonth; d++) {
        const cur = new Date(year, month, d);
        const disabled = cur < today;
        const t = cur.getTime();
        const sTime = state.search.checkIn ? state.search.checkIn.getTime() : null;
        const eTime = state.search.checkOut ? state.search.checkOut.getTime() : null;
        const isStart = sTime === t;
        const isEnd = eTime === t;
        const inRange = sTime && eTime && t > sTime && t < eTime;
        const cls = ['cal-day', disabled ? 'disabled' : '', (isStart || isEnd) ? 'selected' : '', inRange ? 'in-range' : ''].join(' ');
        cells += `<button type="button" class="${cls}" ${disabled ? 'disabled' : ''} data-cal-ts="${t}">${d}</button>`;
      }

      return `
        <div>
          <div class="cal-month-header">
            ${offset === 0 ? `<button type="button" class="cal-nav-btn prev" id="calPrevBtn" ${state.calMonthOffset <= 0 ? 'disabled style="opacity:.35"' : ''}>&#8249;</button>` : ''}
            <span>${monthLabel}</span>
            ${offset === 1 ? `<button type="button" class="cal-nav-btn next" id="calNextBtn">&#8250;</button>` : ''}
          </div>
          <div class="cal-weekdays"><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span></div>
          <div class="cal-days">${cells}</div>
        </div>
      `;
    }).join('');

    const flexOptions = [
      ['exact', 'Exact dates'],
      ['1', '± 1 day'],
      ['2', '± 2 days'],
      ['3', '± 3 days'],
      ['7', '± 7 days'],
    ];

    pop.innerHTML = `
      <div class="cal-tabs">
        <button type="button" class="cal-tab active">Calendar</button>
        <button type="button" class="cal-tab" data-toast="Switch dates directly or pick flexible days below.">I'm flexible</button>
      </div>
      <div class="cal-months-grid">${months}</div>
      <div class="cal-flex-chips">
        ${flexOptions.map(([k, lbl]) => `
          <button type="button" class="flex-chip ${state.search.flexDays === k ? 'active' : ''}" data-flex="${k}">${lbl}</button>
        `).join('')}
      </div>
    `;

    const prevBtn = $('#calPrevBtn', pop);
    const nextBtn = $('#calNextBtn', pop);
    if (prevBtn) prevBtn.addEventListener('click', (e) => { e.stopPropagation(); if (state.calMonthOffset > 0) { state.calMonthOffset--; renderCalendarPopover(); } });
    if (nextBtn) nextBtn.addEventListener('click', (e) => { e.stopPropagation(); state.calMonthOffset++; renderCalendarPopover(); });

    $$('[data-cal-ts]', pop).forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const picked = new Date(Number(btn.getAttribute('data-cal-ts')));
        if (state.calSelectStep === 'start' || !state.search.checkIn || picked <= state.search.checkIn) {
          state.search.checkIn = picked;
          state.search.checkOut = null;
          state.calSelectStep = 'end';
        } else {
          state.search.checkOut = picked;
          state.calSelectStep = 'start';
          setTimeout(closeAllPopovers, 180);
        }
        updateSearchSummary();
        renderCalendarPopover();
      });
    });

    $$('[data-flex]', pop).forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.search.flexDays = btn.getAttribute('data-flex');
        renderCalendarPopover();
      });
    });
  }

  function renderGuestsPopover() {
    const pop = $('#guestsPopover');
    const s = state.search;
    pop.innerHTML = `
      <div class="guest-row">
        <div><div class="guest-row-label">Adults</div></div>
        <div class="stepper">
          <button type="button" class="stepper-btn" data-g="adults" data-d="-1" ${s.adults <= 1 ? 'disabled' : ''}>−</button>
          <span class="stepper-val">${s.adults}</span>
          <button type="button" class="stepper-btn" data-g="adults" data-d="1">+</button>
        </div>
      </div>
      <div class="guest-row">
        <div>
          <div class="guest-row-label">Children</div>
          <div class="guest-row-sub">Ages 0–17</div>
        </div>
        <div class="stepper">
          <button type="button" class="stepper-btn" data-g="children" data-d="-1" ${s.children <= 0 ? 'disabled' : ''}>−</button>
          <span class="stepper-val">${s.children}</span>
          <button type="button" class="stepper-btn" data-g="children" data-d="1">+</button>
        </div>
      </div>
      <div class="guest-row">
        <div><div class="guest-row-label">Rooms</div></div>
        <div class="stepper">
          <button type="button" class="stepper-btn" data-g="rooms" data-d="-1" ${s.rooms <= 1 ? 'disabled' : ''}>−</button>
          <span class="stepper-val">${s.rooms}</span>
          <button type="button" class="stepper-btn" data-g="rooms" data-d="1">+</button>
        </div>
      </div>
      <div class="pets-toggle-row">
        <span>Travelling with pets?</span>
        <input type="checkbox" id="petsCheck" ${s.pets ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--k-blue);cursor:pointer;" />
      </div>
      <button type="button" class="btn-outline-primary" id="guestsDoneBtn" style="width:100%;margin-top:16px;">Done</button>
    `;

    $$('[data-g]', pop).forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = btn.getAttribute('data-g');
        const delta = Number(btn.getAttribute('data-d'));
        const min = key === 'children' ? 0 : 1;
        state.search[key] = Math.max(min, Math.min(12, state.search[key] + delta));
        updateSearchSummary();
        renderGuestsPopover();
      });
    });

    $('#petsCheck', pop).addEventListener('change', (e) => {
      e.stopPropagation();
      state.search.pets = e.target.checked;
    });

    $('#guestsDoneBtn', pop).addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllPopovers();
    });
  }

  /* ------------------------------------------------------------------------
     HOMEPAGE RENDERING
     ------------------------------------------------------------------------ */
  function createDealCardHtml(prop) {
    const isSaved = state.saved.includes(prop.id);
    const nights = getNights();
    const curPrice = effectivePrice(prop) * nights;
    const oldPrice = prop.oldPrice * nights;
    return `
      <article class="deal-card" data-open-prop="${prop.id}">
        <div class="deal-img-wrap">
          <img src="${prop.img}" alt="${prop.name}" loading="lazy" />
          <button type="button" class="heart-btn ${isSaved ? 'saved' : ''}" data-toggle-save="${prop.id}" aria-label="Save property">
            ${heartSvg(isSaved)}
          </button>
        </div>
        <div class="deal-body">
          ${prop.genius ? `<span class="genius-tag">Genius</span>` : ''}
          <h3 class="deal-title">${prop.name}</h3>
          <div class="deal-location">${prop.city}, ${prop.area}</div>
          <div class="score-row">
            <span class="score-badge">${prop.score.toFixed(1)}</span>
            <span class="score-text">${prop.scoreLabel}</span>
            <span class="score-reviews">${prop.reviews.toLocaleString()} reviews</span>
          </div>
          ${prop.dealBadge ? `<span class="deal-badge-green">${prop.dealBadge}</span>` : ''}
          <div class="deal-price-block">
            <span class="deal-nights-label">${nights} night${nights > 1 ? 's' : ''}</span>
            <span class="price-old">${formatMoney(oldPrice)}</span>
            <span class="price-new">${formatMoney(curPrice)}</span>
          </div>
        </div>
      </article>
    `;
  }

  function renderHomeSections() {
    // Property types
    $('#propTypeTrack').innerHTML = PROPERTY_TYPES.map(pt => `
      <button class="prop-type-card" data-search-type="${pt.id}">
        <div class="prop-type-img-wrap">
          <img class="prop-type-img" src="${pt.img}" alt="${pt.name}" loading="lazy" />
        </div>
        <div class="prop-type-name">${pt.name}</div>
      </button>
    `).join('');

    // Trending Top & Bottom
    const renderTrendCard = (id) => {
      const d = DESTINATIONS.find(x => x.id === id);
      return `
        <div class="trending-card" data-search-dest="${d.name}">
          <img src="${d.img}" alt="${d.name}" loading="lazy" />
          <div class="trending-label">${d.name} <span>${d.flag}</span></div>
        </div>
      `;
    };
    $('#trendingTop').innerHTML = TRENDING_TOP.map(renderTrendCard).join('');
    $('#trendingBottom').innerHTML = TRENDING_BOTTOM.map(renderTrendCard).join('');

    // Explore India
    const indiaDests = DESTINATIONS.filter(d => d.country === 'India');
    $('#exploreTrack').innerHTML = indiaDests.map(d => `
      <button class="prop-type-card" data-search-dest="${d.name}">
        <div class="prop-type-img-wrap">
          <img class="prop-type-img" src="${d.img}" alt="${d.name}" loading="lazy" />
        </div>
        <div class="prop-type-name">${d.name}</div>
      </button>
    `).join('');

    // Quick Planner
    renderPlannerTrack();

    // Weekend Deals (hide cleanly if no real deals exist)
    const weekendProps = PROPERTIES.filter(p => p.weekendDeal);
    const weekendSec = $('#weekendTrack').closest('section');
    if (weekendSec) weekendSec.style.display = weekendProps.length ? '' : 'none';
    $('#weekendTrack').innerHTML = weekendProps.map(createDealCardHtml).join('');

    // Homes Guests Love (hide cleanly if empty)
    const homesProps = PROPERTIES.filter(p => p.homeGuestLove);
    const homesSec = $('#homesTrack').closest('section');
    if (homesSec) homesSec.style.display = homesProps.length ? '' : 'none';
    $('#homesTrack').innerHTML = homesProps.map(createDealCardHtml).join('');

    // Destination Link Tabs
    renderDestLinkTabs();

    // Footer columns are now rendered natively in index.html luxury black-gold footer

    bindCardInteractions();
  }

  function renderPlannerTrack() {
    const list = DESTINATIONS.filter(d => d.category.includes(state.activeVibe));
    const display = list.length >= 4 ? list : [...list, ...DESTINATIONS.filter(d => !list.includes(d))].slice(0, 6);
    $('#plannerTrack').innerHTML = display.map(d => `
      <button class="prop-type-card" data-search-dest="${d.name}">
        <div class="prop-type-img-wrap">
          <img class="prop-type-img" src="${d.img}" alt="${d.name}" loading="lazy" />
        </div>
        <div class="prop-type-name">${d.name}</div>
        <div class="prop-type-count">${d.distance}</div>
      </button>
    `).join('');
    bindCardInteractions($('#plannerTrack'));
  }

  function renderDestLinkTabs() {
    const tabs = Object.keys(DEST_LINK_TABS);
    $('#destLinkTabs').innerHTML = tabs.map(t => `
      <button class="link-tab ${state.activeDestTab === t ? 'active' : ''}" data-dest-tab="${t}">${t}</button>
    `).join('');

    $('#destLinksGrid').innerHTML = DEST_LINK_TABS[state.activeDestTab].map(([name, sub]) => `
      <button class="dest-link-item" data-search-dest="${name.split(' ')[0]}">
        <strong>${name}</strong>
        <span>${sub}</span>
      </button>
    `).join('');

    $$('[data-dest-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeDestTab = btn.getAttribute('data-dest-tab');
        renderDestLinkTabs();
      });
    });
    bindCardInteractions($('#destLinksGrid'));
  }

  /* ------------------------------------------------------------------------
     VIEW SWITCHING (HOME / RESULTS / VERTICAL)
     ------------------------------------------------------------------------ */
  function setView(viewName) {
    state.view = viewName;
    $('#homeView').classList.toggle('hidden', viewName !== 'home');
    $('#resultsView').classList.toggle('hidden', viewName !== 'results');
    $('#verticalView').classList.toggle('hidden', viewName !== 'vertical');
    $('#heroSection').classList.toggle('compact', viewName === 'results');

    const heroTitle = $('#heroTitle');
    const heroSubtitle = $('#heroSubtitle');
    if (viewName === 'home' || viewName === 'results') {
      heroTitle.innerHTML = 'Find your <span class="hero-gold">next stay</span>';
      heroSubtitle.textContent = 'Search low prices on hotels, homes and much more...';
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openVertical(verticalKey) {
    state.vertical = verticalKey;
    $$('.product-tab').forEach(t => t.classList.toggle('active', t.getAttribute('data-vertical') === verticalKey));

    if (verticalKey === 'stays') {
      setView('home');
      return;
    }

    const data = VERTICAL_CONTENT[verticalKey];
    $('#heroTitle').textContent = data.title;
    $('#heroSubtitle').textContent = data.subtitle;
    setView('vertical');

    $('#verticalView').innerHTML = `
      <div class="container">
        <button class="btn-outline-primary" id="backToStaysBtn" style="margin-bottom:18px;">← Back to Stays</button>
        <h2 class="section-heading">${data.title}</h2>
        <p class="section-subheading">${data.subtitle}</p>
        <div class="service-cards-grid">
          ${data.cards.map(c => `
            <div class="service-card">
              <img src="${c.img}" alt="${c.title}" />
              <div class="service-card-body">
                <span class="deal-badge-green">${c.badge}</span>
                <h3>${c.title}</h3>
                <p>${c.desc}</p>
                <div class="service-price-row">
                  <div>
                    <div style="font-size:11px;color:var(--k-text-secondary);">From</div>
                    <strong style="font-size:18px;">${formatMoney(c.price)}</strong>
                  </div>
                  <button class="btn-primary" data-book-service="${c.title}|${c.price}">Book now</button>
                </div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    $('#backToStaysBtn').addEventListener('click', () => openVertical('stays'));
    $$('[data-book-service]', $('#verticalView')).forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.user) {
          showToast('Please sign in or register before booking.');
          openAuthModal('signin');
          return;
        }
        const [title] = btn.getAttribute('data-book-service').split('|');
        openInfoModal('contact');
        setTimeout(() => {
          const subj = $('#cntSubject');
          if (subj) subj.value = `Booking Enquiry: ${title}`;
        }, 50);
      });
    });
  }

  /* ------------------------------------------------------------------------
     SEARCH RESULTS & FILTERS
     ------------------------------------------------------------------------ */
  function getFilteredProperties() {
    const q = state.search.query.trim().toLowerCase();
    const f = state.filters;

    let list = PROPERTIES.filter(p => {
      const matchQuery = !q ||
        p.city.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.area.toLowerCase().includes(q) ||
        p.type.toLowerCase().includes(q);
      if (!matchQuery) return false;
      if (effectivePrice(p) > f.maxPrice) return false;
      if (f.types.length && !f.types.includes(p.type)) return false;
      if (f.stars.length && !f.stars.includes(p.stars)) return false;
      if (f.minScore && p.score < f.minScore) return false;
      if (f.freeCancel && !p.freeCancel) return false;
      if (f.breakfast && !p.breakfast) return false;
      if (f.genius && !p.genius) return false;
      if (f.dealsOnly && !p.dealBadge) return false;
      return true;
    });

    if (state.sort === 'price_asc') list.sort((a, b) => effectivePrice(a) - effectivePrice(b));
    else if (state.sort === 'price_desc') list.sort((a, b) => effectivePrice(b) - effectivePrice(a));
    else if (state.sort === 'score') list.sort((a, b) => b.score - a.score);
    else if (state.sort === 'stars') list.sort((a, b) => b.stars - a.stars);
    else list.sort((a, b) => (b.score * 100 - b.price / 1000) - (a.score * 100 - a.price / 1000));

    return list;
  }

  function renderResultsView() {
    const view = $('#resultsView');
    const nights = getNights();
    const list = getFilteredProperties();
    const qTitle = state.search.query.trim() || 'All destinations';

    const f = state.filters;
    const typeCounts = PROPERTY_TYPES.map(pt => ({
      id: pt.id,
      name: pt.name,
      count: PROPERTIES.filter(p => p.type === pt.id).length,
    }));

    const activeChips = [];
    f.types.forEach(t => activeChips.push({ label: t, action: () => { f.types = f.types.filter(x => x !== t); renderResultsView(); } }));
    f.stars.forEach(s => activeChips.push({ label: `${s} stars`, action: () => { f.stars = f.stars.filter(x => x !== s); renderResultsView(); } }));
    if (f.freeCancel) activeChips.push({ label: 'Free cancellation', action: () => { f.freeCancel = false; renderResultsView(); } });
    if (f.breakfast) activeChips.push({ label: 'Breakfast included', action: () => { f.breakfast = false; renderResultsView(); } });
    if (f.genius) activeChips.push({ label: 'Genius', action: () => { f.genius = false; renderResultsView(); } });
    if (f.dealsOnly) activeChips.push({ label: 'Deals', action: () => { f.dealsOnly = false; renderResultsView(); } });
    if (f.minScore) activeChips.push({ label: `${f.minScore}+ score`, action: () => { f.minScore = 0; renderResultsView(); } });

    view.innerHTML = `
      <div class="container">
        <div class="breadcrumbs">
          <button type="button" id="bcHome">Home</button> ›
          <span>${qTitle}</span> ›
          <strong>Search results</strong>
        </div>

        <div class="results-layout">
          <!-- Sidebar Filters -->
          <aside class="filters-sidebar">
            <div class="filters-header">
              <span>Filter by:</span>
              <button type="button" id="clearFiltersBtn" style="font-size:12px;color:var(--k-blue);font-weight:600;">Clear all</button>
            </div>

            <div class="filter-group">
              <h4>Your budget (per night)</h4>
              <input type="range" class="price-range-slider" id="budgetSlider" min="3000" max="35000" step="500" value="${f.maxPrice}" />
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--k-text-secondary);">
                <span>${formatMoney(3000)}</span>
                <strong style="color:var(--k-text);">Up to ${formatMoney(f.maxPrice)}</strong>
              </div>
            </div>

            <div class="filter-group">
              <h4>Popular filters</h4>
              <div class="filter-option"><label><input type="checkbox" data-f-bool="freeCancel" ${f.freeCancel ? 'checked' : ''} /> Free cancellation</label></div>
              <div class="filter-option"><label><input type="checkbox" data-f-bool="breakfast" ${f.breakfast ? 'checked' : ''} /> Breakfast included</label></div>
              <div class="filter-option"><label><input type="checkbox" data-f-bool="genius" ${f.genius ? 'checked' : ''} /> Genius properties</label></div>
              <div class="filter-option"><label><input type="checkbox" data-f-bool="dealsOnly" ${f.dealsOnly ? 'checked' : ''} /> Deals &amp; discounts</label></div>
            </div>

            <div class="filter-group">
              <h4>Property type</h4>
              ${typeCounts.map(pt => `
                <div class="filter-option">
                  <label><input type="checkbox" data-f-type="${pt.id}" ${f.types.includes(pt.id) ? 'checked' : ''} /> ${pt.name}</label>
                  <span class="filter-count">${pt.count}</span>
                </div>
              `).join('')}
            </div>

            <div class="filter-group">
              <h4>Property rating</h4>
              ${[5, 4].map(st => `
                <div class="filter-option">
                  <label><input type="checkbox" data-f-star="${st}" ${f.stars.includes(st) ? 'checked' : ''} /> ${st} stars <span class="stars">${starsHtml(st)}</span></label>
                </div>
              `).join('')}
            </div>

            <div class="filter-group">
              <h4>Review score</h4>
              ${[[9, 'Superb: 9+'], [8.5, 'Fabulous: 8.5+'], [0, 'All scores']].map(([val, lbl]) => `
                <div class="filter-option">
                  <label><input type="radio" name="minScore" data-f-score="${val}" ${f.minScore === val ? 'checked' : ''} /> ${lbl}</label>
                </div>
              `).join('')}
            </div>
          </aside>

          <!-- Results List -->
          <div>
            <div class="results-header-bar">
              <div>
                <h2>${qTitle}: ${list.length} propert${list.length === 1 ? 'y' : 'ies'} found</h2>
                <div style="font-size:13px;color:var(--k-text-secondary);margin-top:2px;">
                  ${formatDateShort(state.search.checkIn)} – ${formatDateShort(state.search.checkOut)} · ${nights} night${nights > 1 ? 's' : ''} · ${state.search.adults} adults
                </div>
              </div>
              <div class="sort-pill">
                <span>Sort by:</span>
                <select class="sort-select" id="sortSelect">
                  <option value="top" ${state.sort === 'top' ? 'selected' : ''}>Our top picks</option>
                  <option value="price_asc" ${state.sort === 'price_asc' ? 'selected' : ''}>Price (lowest first)</option>
                  <option value="price_desc" ${state.sort === 'price_desc' ? 'selected' : ''}>Price (highest first)</option>
                  <option value="score" ${state.sort === 'score' ? 'selected' : ''}>Review score (highest first)</option>
                  <option value="stars" ${state.sort === 'stars' ? 'selected' : ''}>Star rating (highest first)</option>
                </select>
              </div>
            </div>

            ${activeChips.length ? `
              <div class="active-chips">
                ${activeChips.map((c, i) => `<button type="button" class="active-chip" data-chip-idx="${i}">${c.label} &times;</button>`).join('')}
              </div>
            ` : ''}

            ${list.length ? list.map(prop => {
              const isSaved = state.saved.includes(prop.id);
              const totalPrice = effectivePrice(prop) * nights;
              const totalOld = prop.oldPrice * nights;
              const totalTaxes = Math.round(totalPrice * 0.12);
              return `
                <article class="result-card">
                  <div class="result-photo-wrap" data-open-prop="${prop.id}">
                    <img src="${prop.img}" alt="${prop.name}" />
                    <button type="button" class="heart-btn ${isSaved ? 'saved' : ''}" data-toggle-save="${prop.id}" aria-label="Save property">
                      ${heartSvg(isSaved)}
                    </button>
                  </div>

                  <div class="result-info">
                    <div class="result-title-row">
                      <button type="button" class="result-title" data-open-prop="${prop.id}">${prop.name}</button>
                      <span class="stars">${starsHtml(prop.stars)}</span>
                    </div>
                    <div class="result-location">${prop.area}, ${prop.city} <span>• ${prop.distance}</span></div>
                    <div class="result-badges">
                      ${prop.genius ? `<span class="genius-tag" style="margin:0;">Genius${state.user ? ' 10% off' : ''}</span>` : ''}
                      ${prop.dealBadge ? `<span class="deal-badge-green" style="margin:0;">${prop.dealBadge}</span>` : ''}
                    </div>
                    <div class="result-room-box">
                      <div class="result-room-name">${prop.roomName}</div>
                      <div class="result-room-meta">${prop.roomMeta}</div>
                      ${prop.breakfast ? `<div class="perk-green">Breakfast included</div>` : ''}
                      ${prop.freeCancel ? `<div class="perk-green">Free cancellation</div>` : ''}
                      ${prop.noPrepay ? `<div style="font-size:12px;color:var(--k-green);">No prepayment needed – pay at the property</div>` : ''}
                      ${prop.roomsLeft <= 3 ? `<div class="urgency-red">Only ${prop.roomsLeft} left at this price on KAYSTA.com</div>` : ''}
                    </div>
                  </div>

                  <div class="result-price-col">
                    <div class="result-rating-box">
                      <div>
                        <div style="font-weight:700;font-size:14px;">${prop.scoreLabel}</div>
                        <div style="font-size:12px;color:var(--k-text-secondary);">${prop.reviews.toLocaleString()} reviews</div>
                      </div>
                      <span class="score-badge">${prop.score.toFixed(1)}</span>
                    </div>

                    <div class="result-price-bottom">
                      <div style="font-size:11px;color:var(--k-text-secondary);">${nights} night${nights > 1 ? 's' : ''}, ${state.search.adults} adults</div>
                      <div>
                        <span class="price-old">${formatMoney(totalOld)}</span>
                        <span class="result-price-value">${formatMoney(totalPrice)}</span>
                      </div>
                      <div class="result-taxes">+ ${formatMoney(totalTaxes)} taxes and charges (12%)</div>
                      <button type="button" class="btn-primary" data-open-prop="${prop.id}">See availability ›</button>
                    </div>
                  </div>
                </article>
              `;
            }).join('') : `
              <div class="empty-state" style="border:1px solid var(--k-border);border-radius:8px;background:#fff;">
                <h4>No properties match those exact filters</h4>
                <p>Try widening your budget slider or clearing one of your selected filters.</p>
                <button class="btn-primary" id="emptyResetBtn" style="margin-top:14px;">Show all properties</button>
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    $('#bcHome').addEventListener('click', () => openVertical('stays'));
    $('#clearFiltersBtn').addEventListener('click', resetFilters);
    const emptyReset = $('#emptyResetBtn');
    if (emptyReset) emptyReset.addEventListener('click', () => { state.search.query = ''; $('#destInput').value = ''; resetFilters(); });

    $('#budgetSlider').addEventListener('change', (e) => {
      state.filters.maxPrice = Number(e.target.value);
      renderResultsView();
    });
    $('#sortSelect').addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderResultsView();
    });

    $$('[data-f-bool]', view).forEach(el => {
      el.addEventListener('change', () => {
        state.filters[el.getAttribute('data-f-bool')] = el.checked;
        renderResultsView();
      });
    });
    $$('[data-f-type]', view).forEach(el => {
      el.addEventListener('change', () => {
        const t = el.getAttribute('data-f-type');
        state.filters.types = el.checked ? [...state.filters.types, t] : state.filters.types.filter(x => x !== t);
        renderResultsView();
      });
    });
    $$('[data-f-star]', view).forEach(el => {
      el.addEventListener('change', () => {
        const s = Number(el.getAttribute('data-f-star'));
        state.filters.stars = el.checked ? [...state.filters.stars, s] : state.filters.stars.filter(x => x !== s);
        renderResultsView();
      });
    });
    $$('[data-f-score]', view).forEach(el => {
      el.addEventListener('change', () => {
        state.filters.minScore = Number(el.getAttribute('data-f-score'));
        renderResultsView();
      });
    });
    $$('[data-chip-idx]', view).forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-chip-idx'));
        activeChips[idx].action();
      });
    });

    bindCardInteractions(view);
  }

  function resetFilters() {
    state.filters = { maxPrice: 35000, types: [], stars: [], minScore: 0, freeCancel: false, breakfast: false, genius: false, dealsOnly: false };
    renderResultsView();
  }

  function triggerSearch(opts = {}) {
    if (opts.query !== undefined) {
      state.search.query = opts.query;
      $('#destInput').value = opts.query;
    } else {
      state.search.query = $('#destInput').value.trim();
    }
    state.filters.types = opts.type ? [opts.type] : [];
    state.filters.dealsOnly = !!opts.dealsOnly;
    if (opts.homesOnly) state.filters.types = ['Apartment', 'Villa', 'Cabin'];
    if ($('#entireHomesCheck').checked && !state.filters.types.length) {
      state.filters.types = ['Apartment', 'Villa', 'Cabin'];
    }
    closeAllPopovers();
    updateSearchSummary();
    setView('results');
    renderResultsView();
  }

  /* ------------------------------------------------------------------------
     MODALS (Property Details, Checkout, Auth, Currency, Language, Saved, Bookings)
     ------------------------------------------------------------------------ */
  function openModal(html, sizeClass = '') {
    const root = $('#modalRoot');
    root.innerHTML = `
      <div class="modal-overlay" id="activeModalOverlay">
        <div class="modal-dialog ${sizeClass}" role="dialog" aria-modal="true">
          ${html}
        </div>
      </div>
    `;
    const overlay = $('#activeModalOverlay');
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    $$('.modal-close', overlay).forEach(btn => btn.addEventListener('click', closeModal));
  }

  function closeModal() {
    $('#modalRoot').innerHTML = '';
  }

  function openPropertyModal(propId) {
    const prop = PROPERTIES.find(p => p.id === propId);
    if (!prop) return;
    const isSaved = state.saved.includes(prop.id);
    const nights = getNights();
    const gallery = prop.gallery.slice(0, 5);

    openModal(`
      <div class="modal-header">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <h3>${prop.name}</h3>
            <span class="stars">${starsHtml(prop.stars)}</span>
            ${prop.genius ? `<span class="genius-tag" style="margin:0;">Genius</span>` : ''}
          </div>
          <div style="font-size:12px;color:var(--k-text-secondary);margin-top:2px;">📍 ${prop.area}, ${prop.city} · ${prop.distance}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button type="button" class="btn-outline-primary" id="modalSaveBtn">${isSaved ? '♥ Saved' : '♡ Save'}</button>
          <button type="button" class="modal-close" aria-label="Close">&times;</button>
        </div>
      </div>
      <div class="modal-body">
        <div class="photo-mosaic">
          ${gallery.map(src => `<img src="${src}" alt="${prop.name}" />`).join('')}
        </div>

        <div class="prop-detail-grid">
          <div>
            <h4 style="font-size:17px;margin-bottom:8px;">About this property</h4>
            <p style="color:var(--k-text-secondary);line-height:1.6;">${prop.description}</p>
            <h4 style="font-size:15px;margin-top:16px;">Most popular facilities</h4>
            <div class="amenity-chips">
              ${prop.amenities.map(a => `<span class="amenity-chip">✓ ${a}</span>`).join('')}
            </div>
          </div>

          <div class="highlight-box">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
              <span class="score-badge" style="width:36px;height:36px;font-size:16px;">${prop.score.toFixed(1)}</span>
              <div>
                <div style="font-weight:700;font-size:15px;">${prop.scoreLabel}</div>
                <div style="font-size:12px;color:var(--k-text-secondary);">${prop.reviews.toLocaleString()} verified reviews</div>
              </div>
            </div>
            <h4>Property highlights</h4>
            <p style="font-size:13px;color:var(--k-text-secondary);">Top Location: Highly rated by recent guests (${Math.min(9.9, prop.score + 0.2).toFixed(1)})</p>
            ${['Cleanliness', 'Comfort', 'Location', 'Value for money'].map((lbl, i) => {
              const sc = Math.min(9.9, prop.score - 0.1 + (i % 2 ? 0.2 : 0)).toFixed(1);
              return `
                <div class="review-bar-row">
                  <span style="min-width:92px;">${lbl}</span>
                  <div class="review-bar-track"><div class="review-bar-fill" style="width:${sc * 10}%"></div></div>
                  <strong>${sc}</strong>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <h4 style="font-size:18px;margin-top:6px;">Select rooms for ${nights} night${nights > 1 ? 's' : ''} (${formatDateShort(state.search.checkIn)} – ${formatDateShort(state.search.checkOut)})</h4>
        <table class="rooms-table">
          <thead>
            <tr>
              <th>Accommodation type</th>
              <th>Guests</th>
              <th>Price for ${nights} night${nights > 1 ? 's' : ''}</th>
              <th>Your choices</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${prop.rooms.map(r => {
              const unitPrice = state.user && prop.genius ? Math.round(r.price * 0.9) : r.price;
              const tot = unitPrice * nights;
              return `
                <tr>
                  <td>
                    <strong style="color:var(--k-blue);font-size:14px;">${r.name}</strong>
                    <div style="font-size:12px;color:var(--k-text-secondary);margin-top:3px;">${r.bed}</div>
                  </td>
                  <td>${'👤'.repeat(Math.min(4, r.guests))}</td>
                  <td>
                    <strong style="font-size:16px;">${formatMoney(tot)}</strong>
                    ${state.user && prop.genius ? `<div style="font-size:11px;color:var(--k-green);font-weight:700;">Genius 10% applied</div>` : ''}
                    <div style="font-size:11px;color:var(--k-text-secondary);">+ taxes &amp; charges</div>
                  </td>
                  <td style="font-size:12px;color:var(--k-green);font-weight:600;">${r.perks}</td>
                  <td><button type="button" class="btn-primary" data-reserve-room="${r.id}">Reserve</button></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `);

    $('#modalSaveBtn').addEventListener('click', () => {
      toggleSave(prop.id);
      const nowSaved = state.saved.includes(prop.id);
      $('#modalSaveBtn').textContent = nowSaved ? '♥ Saved' : '♡ Save';
    });

    $$('[data-reserve-room]').forEach(btn => {
      btn.addEventListener('click', () => {
        const room = prop.rooms.find(r => r.id === btn.getAttribute('data-reserve-room'));
        openCheckoutModal(prop, room);
      });
    });
  }

  function openCheckoutModal(prop, room) {
    if (!state.user) {
      showToast('Please sign in or create an account to book.');
      openAuthModal('signin', () => openCheckoutModal(prop, room));
      return;
    }
    openInfoModal('contact');
    setTimeout(() => {
      const subj = $('#cntSubject');
      if (subj) subj.value = `Reservation Request: ${prop.name} (${room.name})`;
      showToast('For instant verified bookings, select any Verified Partner property.');
    }, 60);
  }

  function escHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  async function refreshSessionAndBookings() {
    try {
      const meRes = await fetch('/api/auth/me', { credentials: 'same-origin' });
      const me = await meRes.json();
      if (me.authenticated && me.user) {
        state.user = {
          ...me.user,
          name: `${me.user.firstName || ''} ${me.user.lastName || ''}`.trim() || me.user.email,
        };
        const bkRes = await fetch('/api/customer/bookings', { credentials: 'same-origin' });
        if (bkRes.ok) {
          const bkData = await bkRes.json();
          state.bookings = bkData.bookings || [];
        }
      } else {
        state.user = null;
        state.bookings = [];
      }
      // Clean out any legacy dummy localStorage bookings
      try { localStorage.removeItem('kaysta_bookings'); localStorage.removeItem('kaysta_user'); } catch {}
    } catch {}
    renderHeaderState();
  }

  function openAuthModal(mode = 'signin', onSuccess = null) {
    openModal(`
      <div class="modal-header">
        <h3>${mode === 'register' ? 'Create your KAYSTA account' : 'Sign in to KAYSTA'}</h3>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <p style="font-size:13px;color:var(--k-text-secondary);margin-bottom:14px;">
          ${mode === 'register' ? 'Create a free customer account to book stays and manage My Bookings.' : 'Sign in to book verified properties and view your real bookings.'}
        </p>
        <div id="authErrBox"></div>
        <form id="authForm">
          ${mode === 'register' ? `
            <div class="form-group">
              <label>Full name *</label>
              <input class="form-control" id="authName" required placeholder="e.g. Priya Verma" />
            </div>
            <div class="form-group">
              <label>Mobile number *</label>
              <div class="phone-input-group">
                <select class="form-control" id="authCode">
                  <option value="+91">IN +91</option><option value="+1">US +1</option><option value="+44">UK +44</option><option value="+971">AE +971</option>
                </select>
                <input class="form-control" type="tel" id="authPhone" required placeholder="98765 43210" />
              </div>
            </div>
          ` : ''}
          <div class="form-group">
            <label>${mode === 'register' ? 'Email address *' : 'Email or phone number *'}</label>
            <input class="form-control" type="${mode === 'register' ? 'email' : 'text'}" id="authEmail" required placeholder="${mode === 'register' ? 'you@example.com' : 'you@example.com or 9876543210'}" />
          </div>
          <div class="form-group">
            <label>Password * ${mode === 'register' ? '<small style="color:var(--k-text-secondary);">(min 8 chars)</small>' : ''}</label>
            <input class="form-control" type="password" id="authPw" required ${mode === 'register' ? 'minlength="8"' : ''} placeholder="••••••••" />
          </div>
          <button type="submit" class="btn-primary" id="authSubmitBtn" style="width:100%;height:42px;">${mode === 'register' ? 'Create account' : 'Sign in'}</button>
        </form>
        <div style="text-align:center;margin-top:14px;font-size:13px;color:var(--k-text-secondary);">
          ${mode === 'register'
            ? `Already have an account? <button type="button" id="switchAuthMode" style="color:var(--k-gold);font-weight:700;">Sign in</button>`
            : `New to KAYSTA.com? <button type="button" id="switchAuthMode" style="color:var(--k-gold);font-weight:700;">Create account</button>`}
        </div>
      </div>
    `, 'small');

    $('#switchAuthMode').addEventListener('click', () => openAuthModal(mode === 'register' ? 'signin' : 'register', onSuccess));

    $('#authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#authSubmitBtn');
      const errBox = $('#authErrBox');
      btn.disabled = true;
      errBox.innerHTML = '';
      try {
        const url = mode === 'register' ? '/api/auth/register-customer' : '/api/auth/login';
        const payload = mode === 'register'
          ? {
              fullName: $('#authName').value.trim(),
              email: $('#authEmail').value.trim(),
              phoneCode: $('#authCode').value,
              phone: $('#authPhone').value.trim(),
              password: $('#authPw').value,
            }
          : {
              identifier: $('#authEmail').value.trim(),
              password: $('#authPw').value,
            };
        const res = await fetch(url, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Authentication failed.');
        await refreshSessionAndBookings();
        closeModal();
        showToast(mode === 'register' ? `Welcome, ${state.user.name}! Your account is ready.` : `Signed in as ${state.user.name}!`);
        renderHomeSections();
        if (state.view === 'results') renderResultsView();
        if (typeof onSuccess === 'function') onSuccess();
      } catch (err) {
        errBox.innerHTML = `<div style="background:rgba(255,92,108,0.14);border:1px solid #ff5c6c;color:#ff8a96;padding:10px 12px;border-radius:6px;font-size:13px;margin-bottom:12px;">${escHtml(err.message)}</div>`;
        btn.disabled = false;
      }
    });
  }

  function openAccountModal() {
    openModal(`
      <div class="modal-header">
        <h3>Your KAYSTA account</h3>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <div style="display:flex;align-items:center;gap:14px;margin-bottom:18px;">
          <div class="user-avatar" style="width:48px;height:48px;font-size:18px;">${state.user.name.slice(0, 2).toUpperCase()}</div>
          <div>
            <strong style="font-size:17px;">${state.user.name}</strong>
            <div style="font-size:13px;color:var(--k-text-secondary);">${state.user.email}</div>
            <span class="genius-tag" style="margin-top:4px;">Genius Level 1 • 10% off stays</span>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <button class="btn-outline-primary" id="accSavedBtn">Saved properties (${state.saved.length})</button>
          <button class="btn-outline-primary" id="accBookBtn">My bookings (${state.bookings.length})</button>
          <button class="btn-outline-primary" id="accSignOutBtn" style="border-color:var(--k-red);color:var(--k-red);">Sign out</button>
        </div>
      </div>
    `, 'small');
    $('#accSavedBtn').addEventListener('click', openSavedModal);
    $('#accBookBtn').addEventListener('click', openBookingsModal);
    $('#accSignOutBtn').addEventListener('click', async () => {
      try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch {}
      state.user = null;
      state.bookings = [];
      renderHeaderState();
      renderHomeSections();
      if (state.view === 'results') renderResultsView();
      closeModal();
      showToast('Signed out of KAYSTA.');
    });
  }

  function openCurrencyModal() {
    openModal(`
      <div class="modal-header">
        <h3>Select your currency</h3>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <div class="locale-grid">
          ${Object.values(CURRENCIES).map(c => `
            <button type="button" class="locale-option ${state.currency === c.code ? 'active' : ''}" data-pick-cur="${c.code}">
              <strong style="min-width:44px;">${c.code}</strong>
              <span style="font-size:13px;">${c.label} (${c.symbol.trim()})</span>
            </button>
          `).join('')}
        </div>
      </div>
    `, 'small');
    $$('[data-pick-cur]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.currency = btn.getAttribute('data-pick-cur');
        saveLS('kaysta_currency', state.currency);
        renderHeaderState();
        renderHomeSections();
        if (state.view === 'results') renderResultsView();
        closeModal();
        showToast(`Currency updated to ${state.currency}`);
      });
    });
  }

  function openLanguageModal() {
    openModal(`
      <div class="modal-header">
        <h3>Select your language</h3>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <div class="locale-grid">
          ${LANGUAGES.map(l => `
            <button type="button" class="locale-option ${state.language === l.code ? 'active' : ''}" data-pick-lang="${l.code}">
              <span style="font-size:20px;">${l.flag}</span>
              <span>${l.label}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `, 'small');
    $$('[data-pick-lang]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.language = btn.getAttribute('data-pick-lang');
        saveLS('kaysta_lang', state.language);
        renderHeaderState();
        closeModal();
        const chosen = LANGUAGES.find(l => l.code === state.language);
        showToast(`Language preference set to ${chosen.label}`);
      });
    });
  }

  function openSavedModal() {
    const items = PROPERTIES.filter(p => state.saved.includes(p.id));
    openModal(`
      <div class="modal-header">
        <h3>Your saved properties (${items.length})</h3>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        ${items.length ? items.map(p => `
          <div style="display:flex;align-items:center;gap:14px;border:1px solid var(--k-border);border-radius:8px;padding:10px;margin-bottom:10px;">
            <img src="${p.img}" alt="${p.name}" style="width:92px;height:72px;object-fit:cover;border-radius:6px;" />
            <div style="flex:1;">
              <strong style="font-size:15px;">${p.name}</strong>
              <div style="font-size:12px;color:var(--k-text-secondary);">${p.city} · ${p.score.toFixed(1)} ${p.scoreLabel}</div>
              <strong style="font-size:14px;">${formatMoney(effectivePrice(p))} / night</strong>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="btn-primary" data-open-from-saved="${p.id}">View</button>
              <button class="btn-outline-primary" data-remove-saved="${p.id}">Remove</button>
            </div>
          </div>
        `).join('') : `<div class="empty-state"><h4>No saved stays yet</h4><p>Tap the heart icon on any hotel, villa or resort to build your wishlist.</p></div>`}
      </div>
    `, 'medium');

    $$('[data-open-from-saved]').forEach(btn => btn.addEventListener('click', () => openPropertyModal(btn.getAttribute('data-open-from-saved'))));
    $$('[data-remove-saved]').forEach(btn => btn.addEventListener('click', () => { toggleSave(btn.getAttribute('data-remove-saved')); openSavedModal(); }));
  }

  async function openBookingsModal() {
    if (!state.user) {
      openModal(`
        <div class="modal-header">
          <h3>My Bookings</h3>
          <button type="button" class="modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="modal-body" style="text-align:center;padding:30px 20px;">
          <h4 style="font-size:18px;margin-bottom:8px;">Sign in to view your bookings</h4>
          <p style="color:var(--k-text-secondary);font-size:13.5px;margin-bottom:18px;">Your confirmed bookings and cancellation details are linked securely to your KAYSTA.com account.</p>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
            <button type="button" class="btn-primary" id="mbSignInBtn">Sign in</button>
            <button type="button" class="btn-outline-primary" id="mbRegBtn">Create account</button>
          </div>
        </div>
      `, 'small');
      $('#mbSignInBtn').addEventListener('click', () => openAuthModal('signin', openBookingsModal));
      $('#mbRegBtn').addEventListener('click', () => openAuthModal('register', openBookingsModal));
      return;
    }

    try {
      const res = await fetch('/api/customer/bookings', { credentials: 'same-origin' });
      if (res.ok) {
        const data = await res.json();
        state.bookings = data.bookings || [];
        renderHeaderState();
      }
    } catch {}

    openModal(`
      <div class="modal-header">
        <h3>My Bookings (${state.bookings.length})</h3>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        ${state.bookings.length ? state.bookings.map((b) => {
          const isCancelled = b.status === 'CANCELLED';
          const statusColor = isCancelled ? '#ff5c6c' : b.status === 'CONFIRMED' || b.status === 'COMPLETED' ? '#3ddc84' : '#ffc400';
          return `
            <div style="border:1px solid var(--k-border);border-radius:10px;padding:14px;margin-bottom:14px;background:#141414;">
              <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start;">
                <img src="${escHtml(b.cover_photo || '/assets/hotel.jpg')}" alt="${escHtml(b.hotel_name)}" style="width:128px;height:102px;object-fit:cover;border-radius:8px;flex-shrink:0;border:1px solid rgba(255,196,0,0.3);" />
                <div style="flex:1;min-width:220px;">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
                    <div>
                      <span style="display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:700;border:1px solid ${statusColor};color:${statusColor};margin-bottom:4px;">${escHtml(String(b.status || '').replace(/_/g, ' '))}</span>
                      <h4 style="font-size:17px;color:#fff;margin:2px 0;">${escHtml(b.hotel_name)}</h4>
                      <div style="font-size:12px;color:var(--k-text-secondary);">📍 ${escHtml(b.hotel_address || 'Address available in details')}</div>
                    </div>
                    <div style="text-align:right;">
                      <strong style="font-size:18px;color:var(--k-gold);">${formatMoney(b.total_amount)}</strong>
                      <div style="font-size:11px;color:var(--k-text-secondary);">Payment: <strong>${escHtml(String(b.payment_status || '').replace(/_/g, ' '))}</strong></div>
                    </div>
                  </div>
                  <div style="font-size:12.5px;color:#e0e0e0;margin-top:8px;line-height:1.55;">
                    <strong>Booking ID:</strong> ${escHtml(b.id)} &nbsp;·&nbsp; <strong>Booked:</strong> ${escHtml(b.created_at_ist)}<br/>
                    <strong>Stay:</strong> ${escHtml(b.check_in)} → ${escHtml(b.check_out)} (${b.total_days || (b.nights + 1)}D / ${b.nights}N)<br/>
                    <strong>Guests:</strong> ${b.adults} Adult(s), ${b.children} Child(ren) · ${b.rooms_count} Room(s)
                    ${isCancelled ? `<br/><span style="color:#ff8a96;">Cancelled on ${escHtml(b.cancelled_at_ist)} · Refund: ₹${Number(b.refund_amount || 0).toLocaleString('en-IN')} (${escHtml(b.refund_status || 'NONE')})</span>` : ''}
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
                    <button type="button" class="btn-outline-primary" style="padding:6px 12px;font-size:12px;" data-mb-view="${escHtml(b.id)}">View booking details</button>
                    ${b.can_download_pdf ? `<a href="/api/bookings/${encodeURIComponent(b.id)}/confirmation.pdf" class="btn-primary" style="padding:6px 12px;font-size:12px;text-decoration:none;">Download Booking Confirmation</a>` : ''}
                    ${b.customer_care_phone ? `<a href="tel:${escHtml(String(b.customer_care_phone).replace(/\s+/g, ''))}" class="btn-outline-primary" style="padding:6px 12px;font-size:12px;text-decoration:none;">Contact property</a>` : ''}
                    ${b.can_cancel ? `<button type="button" style="padding:6px 12px;font-size:12px;border:1px solid #ff5c6c;color:#ff5c6c;border-radius:6px;font-weight:600;" data-mb-cancel="${escHtml(b.id)}">Cancel Booking</button>` : ''}
                  </div>
                </div>
              </div>
            </div>
          `;
        }).join('') : `
          <div class="empty-state" style="padding:36px 20px;">
            <h4 style="font-size:20px;margin-bottom:6px;">No bookings yet</h4>
            <p style="margin-bottom:16px;">Your confirmed bookings will appear here.</p>
            <button type="button" class="btn-primary" id="mbExploreBtn">Explore Hotels</button>
          </div>
        `}
      </div>
    `, 'medium');

    const expBtn = $('#mbExploreBtn');
    if (expBtn) expBtn.addEventListener('click', () => { closeModal(); openVertical('stays'); });

    $$('[data-mb-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        const b = state.bookings.find(x => x.id === btn.getAttribute('data-mb-view'));
        if (!b) return;
        openModal(`
          <div class="modal-header">
            <h3>Booking Details — ${escHtml(b.id)}</h3>
            <button type="button" class="modal-close" aria-label="Close">&times;</button>
          </div>
          <div class="modal-body">
            <img src="${escHtml(b.cover_photo || '/assets/hotel.jpg')}" alt="${escHtml(b.hotel_name)}" style="width:100%;height:190px;object-fit:cover;border-radius:8px;margin-bottom:12px;" />
            <h4 style="font-size:19px;color:var(--k-gold);">${escHtml(b.hotel_name)}</h4>
            <p style="font-size:13px;color:var(--k-text-secondary);margin-bottom:12px;">📍 ${escHtml(b.hotel_address || '')}</p>
            <div class="checkout-summary">
              <div class="summary-line"><span>Booking ID</span><strong>${escHtml(b.id)}</strong></div>
              <div class="summary-line"><span>Status</span><strong>${escHtml(b.status)}</strong></div>
              <div class="summary-line"><span>Payment Status</span><strong>${escHtml(String(b.payment_status || '').replace(/_/g, ' '))}</strong></div>
              <div class="summary-line"><span>Booked On (IST)</span><strong>${escHtml(b.created_at_ist)}</strong></div>
              <div class="summary-line"><span>Check-in / Check-out</span><strong>${escHtml(b.check_in)} → ${escHtml(b.check_out)}</strong></div>
              <div class="summary-line"><span>Duration</span><strong>${b.total_days || (b.nights + 1)} Days / ${b.nights} Nights</strong></div>
              <div class="summary-line"><span>Guests / Rooms</span><strong>${b.adults} Adult(s), ${b.children} Child(ren) · ${b.rooms_count} Room(s)</strong></div>
              <div class="summary-line"><span>Room Type</span><strong>${escHtml(b.room_name || 'Standard Room')}</strong></div>
              <div class="summary-line total"><span>Total Amount</span><span>${formatMoney(b.total_amount)}</span></div>
              ${b.special_requests ? `<div style="margin-top:8px;font-size:12.5px;color:#e0e0e0;"><strong>Special Requests:</strong> ${escHtml(b.special_requests)}</div>` : ''}
              ${b.status === 'CANCELLED' ? `<div style="margin-top:10px;padding:10px;border-radius:6px;background:rgba(255,92,108,0.12);border:1px solid #ff5c6c;font-size:12.5px;color:#ff8a96;">Cancelled on ${escHtml(b.cancelled_at_ist)}<br/>Reason: ${escHtml(b.cancellation_reason || 'Not provided')}<br/>Cancellation Charge: ₹${Number(b.cancellation_charge || 0)} · Refund: ₹${Number(b.refund_amount || 0)} (${escHtml(b.refund_status || 'NONE')})</div>` : ''}
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">
              <button type="button" class="btn-outline-primary" id="bdBackBtn">← Back to My Bookings</button>
              ${b.can_download_pdf ? `<a href="/api/bookings/${encodeURIComponent(b.id)}/confirmation.pdf" class="btn-primary" style="text-decoration:none;">Download Booking Confirmation</a>` : ''}
              ${b.customer_care_phone ? `<a href="tel:${escHtml(String(b.customer_care_phone).replace(/\s+/g, ''))}" class="btn-outline-primary" style="text-decoration:none;">Call ${escHtml(b.customer_care_phone)}</a>` : ''}
              ${b.public_business_email ? `<a href="mailto:${escHtml(b.public_business_email)}" class="btn-outline-primary" style="text-decoration:none;">Email Property</a>` : ''}
            </div>
          </div>
        `, 'medium');
        $('#bdBackBtn').addEventListener('click', openBookingsModal);
      });
    });

    $$('[data-mb-cancel]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const bid = btn.getAttribute('data-mb-cancel');
        try {
          const prevRes = await fetch(`/api/customer/bookings/${encodeURIComponent(bid)}/cancel-preview`, { credentials: 'same-origin' });
          const prev = await prevRes.json();
          if (!prevRes.ok) throw new Error(prev.error || 'Cannot cancel booking.');
          openModal(`
            <div class="modal-header">
              <h3>Cancel Booking</h3>
              <button type="button" class="modal-close" aria-label="Close">&times;</button>
            </div>
            <div class="modal-body">
              <h4 style="font-size:18px;color:#ff8a96;margin-bottom:10px;">Are you sure you want to cancel this booking?</h4>
              <div class="checkout-summary" style="margin-bottom:14px;">
                <div class="summary-line"><span>Hotel Name</span><strong>${escHtml(prev.hotelName)}</strong></div>
                <div class="summary-line"><span>Booking ID</span><strong>${escHtml(prev.bookingId)}</strong></div>
                <div class="summary-line"><span>Cancellation Policy</span><span style="text-align:right;max-width:60%;">${escHtml(prev.policyText)}</span></div>
                <div class="summary-line"><span>Cancellation Charges</span><strong>₹${Number(prev.cancellationCharge || 0).toLocaleString('en-IN')}</strong></div>
                <div class="summary-line total"><span>Eligible Refund</span><span>₹${Number(prev.refundAmount || 0).toLocaleString('en-IN')}</span></div>
              </div>
              <div class="form-group">
                <label>Cancellation reason (optional)</label>
                <textarea class="form-control" id="cancelReasonInp" rows="2" placeholder="Change of travel plans, found another option..."></textarea>
              </div>
              <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">
                <button type="button" class="btn-outline-primary" id="keepBookingBtn">Keep Booking</button>
                <button type="button" id="confirmCancelBtn" style="padding:10px 18px;border-radius:6px;background:#d4111e;color:#fff;font-weight:700;">Confirm Cancellation</button>
              </div>
            </div>
          `, 'small');
          $('#keepBookingBtn').addEventListener('click', openBookingsModal);
          $('#confirmCancelBtn').addEventListener('click', async () => {
            const cbtn = $('#confirmCancelBtn');
            cbtn.disabled = true;
            cbtn.textContent = 'Cancelling...';
            try {
              const cRes = await fetch(`/api/customer/bookings/${encodeURIComponent(bid)}/cancel`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: $('#cancelReasonInp').value.trim() }),
              });
              const cData = await cRes.json().catch(() => ({}));
              if (!cRes.ok) throw new Error(cData.error || 'Cancellation failed.');
              showToast(cData.message || 'Your booking has been successfully cancelled.');
              openBookingsModal();
            } catch (err) {
              showToast(err.message);
              cbtn.disabled = false;
              cbtn.textContent = 'Confirm Cancellation';
            }
          });
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  function openListPropertyModal() {
    openModal(`
      <div class="modal-header">
        <h3>List your property on KAYSTA.com</h3>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <p style="font-size:13px;color:var(--k-text-secondary);margin-bottom:14px;">Reach millions of travellers searching for hotels, apartments, villas and homestays every day.</p>
        <form id="listPropForm">
          <div class="form-group"><label>Property name</label><input class="form-control" required placeholder="e.g. Sunlit Garden Villa" /></div>
          <div class="form-row-2">
            <div class="form-group"><label>Property type</label><select class="form-control"><option>Hotel</option><option>Apartment</option><option>Resort</option><option>Villa</option><option>Homestay</option></select></div>
            <div class="form-group"><label>City</label><input class="form-control" required placeholder="e.g. Goa" /></div>
          </div>
          <div class="form-group"><label>Partner email</label><input class="form-control" type="email" required placeholder="host@property.com" /></div>
          <button type="submit" class="btn-primary" style="width:100%;height:42px;">Submit listing request</button>
        </form>
      </div>
    `, 'small');
    $('#listPropForm').addEventListener('submit', (e) => {
      e.preventDefault();
      closeModal();
      showToast('Partner onboarding link sent! Welcome to KAYSTA Extranet.');
    });
  }

  function toggleSave(propId) {
    const idx = state.saved.indexOf(propId);
    if (idx === -1) {
      state.saved.push(propId);
      showToast('Saved to your KAYSTA wishlist.');
    } else {
      state.saved.splice(idx, 1);
      showToast('Removed from your wishlist.');
    }
    saveLS('kaysta_saved', state.saved);
    renderHeaderState();
    $$(`[data-toggle-save="${propId}"]`).forEach(btn => {
      const saved = state.saved.includes(propId);
      btn.classList.toggle('saved', saved);
      btn.innerHTML = heartSvg(saved);
    });
  }

  /* ------------------------------------------------------------------------
     EVENT BINDINGS
     ------------------------------------------------------------------------ */
  function bindCardInteractions(root = document) {
    $$('[data-toggle-save]', root).forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        toggleSave(btn.getAttribute('data-toggle-save'));
      };
    });
    $$('[data-open-prop]', root).forEach(el => {
      el.onclick = () => openPropertyModal(el.getAttribute('data-open-prop'));
    });
    $$('[data-search-dest]', root).forEach(el => {
      el.onclick = () => triggerSearch({ query: el.getAttribute('data-search-dest') });
    });
    $$('[data-search-type]', root).forEach(el => {
      el.onclick = () => triggerSearch({ query: '', type: el.getAttribute('data-search-type') });
    });
    $$('[data-search-deal]', root).forEach(el => {
      el.onclick = () => triggerSearch({ query: '', dealsOnly: true });
    });
    $$('[data-search-homes]', root).forEach(el => {
      el.onclick = () => triggerSearch({ query: '', homesOnly: true });
    });
  }

  function initGlobalEvents() {
    // Brand logo -> home
    $('#logoHomeBtn').addEventListener('click', () => {
      state.search.query = '';
      $('#destInput').value = '';
      openVertical('stays');
    });

    // Header actions
    $('#currencyBtn').addEventListener('click', openCurrencyModal);
    $('#languageBtn').addEventListener('click', openLanguageModal);
    $('#savedNavBtn').addEventListener('click', openSavedModal);
    $('#bookingsNavBtn').addEventListener('click', openBookingsModal);
    // listPropertyBtn & footerListBtn now navigate directly to /list-your-property via <a> href
    const footerAccBtn = $('#footerAccountBtn');
    if (footerAccBtn) footerAccBtn.addEventListener('click', () => state.user ? openAccountModal() : openAuthModal('signin'));
    const footerBookBtn = $('#footerBookingsBtn');
    if (footerBookBtn) footerBookBtn.addEventListener('click', openBookingsModal);
    $('#helpBtn').addEventListener('click', () => showToast('KAYSTA 24/7 Support: support@kaysta.com · +1-800-KAYSTA'));

    // Product Nav Tabs
    $$('.product-tab').forEach(tab => {
      tab.addEventListener('click', () => openVertical(tab.getAttribute('data-vertical')));
    });

    // Search form popovers
    const destField = $('#destField');
    const destInput = $('#destInput');
    const dateField = $('#dateField');
    const guestsField = $('#guestsField');

    destInput.addEventListener('focus', (e) => {
      e.stopPropagation();
      closeAllPopovers();
      destField.classList.add('active');
      renderDestPopover(destInput.value);
      $('#destPopover').classList.remove('hidden');
    });
    destInput.addEventListener('input', () => {
      state.search.query = destInput.value;
      updateSearchSummary();
      renderDestPopover(destInput.value);
      $('#destPopover').classList.remove('hidden');
    });
    $('#destClearBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      destInput.value = '';
      state.search.query = '';
      updateSearchSummary();
      renderDestPopover('');
    });

    dateField.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = $('#calendarPopover').classList.contains('hidden');
      closeAllPopovers();
      if (isHidden) {
        dateField.classList.add('active');
        renderCalendarPopover();
        $('#calendarPopover').classList.remove('hidden');
      }
    });

    guestsField.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = $('#guestsPopover').classList.contains('hidden');
      closeAllPopovers();
      if (isHidden) {
        guestsField.classList.add('active');
        renderGuestsPopover();
        $('#guestsPopover').classList.remove('hidden');
      }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search-field')) closeAllPopovers();
    });

    // Search submit
    $('#searchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.vertical !== 'stays' && state.vertical !== 'packages') {
        showToast(`Showing best ${state.vertical} options for ${destInput.value || 'your trip'}`);
        return;
      }
      triggerSearch();
    });

    // Planner vibe chips
    $$('.planner-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        $$('.planner-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        state.activeVibe = chip.getAttribute('data-vibe');
        renderPlannerTrack();
      });
    });

    // Carousel arrows
    $$('[data-carousel-prev]').forEach(btn => {
      btn.addEventListener('click', () => {
        const track = document.getElementById(btn.getAttribute('data-carousel-prev'));
        track.scrollBy({ left: -Math.max(280, track.clientWidth * 0.78), behavior: 'smooth' });
      });
    });
    $$('[data-carousel-next]').forEach(btn => {
      btn.addEventListener('click', () => {
        const track = document.getElementById(btn.getAttribute('data-carousel-next'));
        track.scrollBy({ left: Math.max(280, track.clientWidth * 0.78), behavior: 'smooth' });
      });
    });

    // Newsletter form (real SQLite backend persistence + duplicate prevention)
    $('#newsletterForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('#newsletterEmail');
      const email = input.value.trim();
      if (!email) return;
      const btn = $('#newsletterForm button[type="submit"]');
      if (btn) btn.disabled = true;
      try {
        const res = await fetch('/api/public/newsletter/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not subscribe.');
        input.value = '';
        showToast(data.message || 'Thank you for subscribing to KAYSTA.com!');
      } catch (err) {
        showToast(err.message || 'Please enter a valid email address.');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Generic toast links
    $$('[data-toast]').forEach(el => {
      el.addEventListener('click', () => showToast(el.getAttribute('data-toast')));
    });

    // Working Luxury Footer Modals (Terms, Privacy, About, Contact)
    $$('[data-footer-modal]').forEach(btn => {
      btn.addEventListener('click', () => openInfoModal(btn.getAttribute('data-footer-modal')));
    });

    // Keyboard Escape closes modals/popovers
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllPopovers();
        closeModal();
      }
    });
  }

  function openInfoModal(type) {
    if (type === 'terms') {
      openModal(`
        <div class="modal-header">
          <h3>Terms &amp; Conditions</h3>
          <button type="button" class="modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="modal-body" style="line-height:1.65;color:var(--k-text-secondary);">
          <p><strong style="color:var(--k-gold);">1. Booking Terms:</strong> All reservations made on KAYSTA.com are subject to real-time availability and the property's cancellation policy displayed at checkout.</p>
          <p style="margin-top:10px;"><strong style="color:var(--k-gold);">2. Partner Properties:</strong> Verified hotels, apartments, villas, and homes listed on KAYSTA.com agree to maintain accurate pricing, photos, and customer care contact details.</p>
          <p style="margin-top:10px;"><strong style="color:var(--k-gold);">3. Payments &amp; Taxes:</strong> Applicable local taxes and platform fees are calculated transparently prior to confirmation.</p>
          <p style="margin-top:10px;"><strong style="color:var(--k-gold);">4. Support:</strong> For any booking assistance, contact KAYSTA GROUPS through the Contact Us form.</p>
        </div>
      `, 'medium');
    } else if (type === 'privacy') {
      openModal(`
        <div class="modal-header">
          <h3>Privacy Policy</h3>
          <button type="button" class="modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="modal-body" style="line-height:1.65;color:var(--k-text-secondary);">
          <p><strong style="color:var(--k-gold);">Data Protection:</strong> KAYSTA.com protects customer and property partner information using salted scrypt password hashing, HTTP-only sessions, and role-based access control.</p>
          <p style="margin-top:10px;"><strong style="color:var(--k-gold);">Partner Privacy:</strong> Property owners' personal phone numbers, date of birth, and residential details remain strictly private and are never displayed publicly.</p>
          <p style="margin-top:10px;"><strong style="color:var(--k-gold);">Booking Details:</strong> Guest name, email, and mobile number are shared only with the authorized property for reservation confirmation and stay support.</p>
        </div>
      `, 'medium');
    } else if (type === 'about') {
      openModal(`
        <div class="modal-header">
          <h3>About KAYSTA.com</h3>
          <button type="button" class="modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="modal-body" style="line-height:1.65;color:var(--k-text-secondary);">
          <p><strong style="color:var(--k-gold);">KAYSTA GROUPS</strong> is a premium hospitality and travel booking platform connecting travellers with verified hotels, luxury villas, apartments, resorts, flights, car rentals, attractions, and airport transfers.</p>
          <p style="margin-top:10px;">Designed &amp; developed by <strong style="color:#fff;">ANU WEB DEVELOPER</strong> with a dedicated Partner Portal, Super Admin management, custom SEO property pages, and real-time booking protection.</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;">
            <a href="/list-your-property" class="btn-primary">List Your Property</a>
            <a href="/hotel-admin/login" class="btn-outline-primary">Hotels Login</a>
          </div>
        </div>
      `, 'medium');
    } else if (type === 'contact') {
      openModal(`
        <div class="modal-header">
          <h3>Contact Us</h3>
          <button type="button" class="modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="modal-body">
          <p style="font-size:13px;color:var(--k-text-secondary);margin-bottom:14px;">Email: <strong style="color:var(--k-gold);">support@kaysta.com</strong> &nbsp;·&nbsp; 24/7 Partner &amp; Guest Support</p>
          <form id="contactUsForm">
            <div class="form-row-2">
              <div class="form-group"><label>Full Name *</label><input class="form-control" id="cntName" required placeholder="Full name" /></div>
              <div class="form-group"><label>Email Address *</label><input class="form-control" id="cntEmail" type="email" required placeholder="you@example.com" /></div>
            </div>
            <div class="form-row-2">
              <div class="form-group"><label>Mobile Number (optional)</label><input class="form-control" id="cntPhone" type="tel" placeholder="+91 98765 43210" /></div>
              <div class="form-group"><label>Subject *</label><input class="form-control" id="cntSubject" required placeholder="Booking enquiry, partner help..." /></div>
            </div>
            <div class="form-group"><label>Message *</label><textarea class="form-control" id="cntMsg" rows="3" required placeholder="How can KAYSTA support help you?"></textarea></div>
            <button type="submit" class="btn-primary" id="cntSendBtn" style="width:100%;height:42px;">Send Message</button>
          </form>
        </div>
      `, 'medium');
      $('#contactUsForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('#cntSendBtn');
        btn.disabled = true;
        try {
          const res = await fetch('/api/public/contact', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: $('#cntName').value.trim(),
              email: $('#cntEmail').value.trim(),
              phone: $('#cntPhone').value.trim(),
              subject: $('#cntSubject').value.trim(),
              message: $('#cntMsg').value.trim(),
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Could not send message.');
          const msg = data.message || 'Thank you for contacting KAYSTA.com. Our team will get back to you shortly.';
          openModal(`
            <div class="modal-header">
              <h3>Enquiry Received</h3>
              <button type="button" class="modal-close" aria-label="Close">&times;</button>
            </div>
            <div class="modal-body" style="text-align:center;padding:28px 20px;">
              <div style="font-size:40px;color:#3ddc84;margin-bottom:8px;">✓</div>
              <p style="font-size:15.5px;color:#fff;font-weight:600;line-height:1.5;margin-bottom:10px;">${escHtml(msg)}</p>
              ${data.enquiryId ? `<div style="font-size:13px;color:var(--k-text-secondary);margin-bottom:18px;">Reference Enquiry ID: <strong style="color:var(--k-gold);">${escHtml(data.enquiryId)}</strong></div>` : ''}
              <button type="button" class="btn-primary" id="cntDoneBtn">Close</button>
            </div>
          `, 'small');
          $('#cntDoneBtn').addEventListener('click', closeModal);
          showToast(msg);
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     LOAD LIVE APPROVED PARTNER PROPERTIES FROM SQLITE BACKEND
     ------------------------------------------------------------------------ */
  function renderExplorePerfectStay(properties = []) {
    const track = $('#epsTrack');
    if (!track) return;
    // Deduplicate by property ID
    const seen = new Set();
    const list = [];
    for (const p of (properties || [])) {
      if (!p || !p.id || seen.has(p.id)) continue;
      seen.add(p.id);
      list.push(p);
    }

    const cards = list.map(p => {
      const price = p.pricing?.promo_active ? p.pricing.promo_price : (p.pricing?.base_price || 0);
      const loc = [p.address?.city, p.address?.state].filter(Boolean).join(', ');
      const href = p.public_url || '#';
      const imgHtml = p.cover_photo
        ? `<img class="eps-card-img" src="${escHtml(p.cover_photo)}" alt="${escHtml(p.name)}" loading="lazy" />`
        : '';
      const isAvail = p.is_available !== 0;
      const availHtml = isAvail
        ? `<div style="font-size:11.5px;font-weight:800;color:#3ddc84;letter-spacing:0.3px;">AVAILABLE</div>`
        : `<div style="font-size:11.5px;font-weight:800;color:#ff4d4f;letter-spacing:0.3px;">NOT AVAILABLE</div>`;
      return `
        <a class="eps-card eps-card-prop" href="${escHtml(href)}" aria-label="${escHtml(p.name)}">
          ${imgHtml}
          <div class="eps-card-scrim"></div>
          <div class="eps-card-info">
            ${availHtml}
            <div class="eps-card-name">${escHtml(p.name)}</div>
            ${loc ? `<div class="eps-card-loc">${escHtml(loc)}</div>` : ''}
            ${price > 0 ? `<div class="eps-card-price">${formatMoney(price)} <small>/ night</small></div>` : ''}
          </div>
        </a>
      `;
    });

    // Always place EXACTLY ONE Plus (+) card immediately after all published properties
    cards.push(`
      <a class="eps-card eps-card-plus" href="/list-your-property" title="List your property on KAYSTA.com" aria-label="List your property on KAYSTA.com">
        <span class="eps-plus-circle">+</span>
        <span class="eps-plus-label">List your property on KAYSTA.com</span>
      </a>
    `);

    // Fill remaining slots up to 4 cards with empty golden-bordered cards (0→[+,E,E,E], 1→[P1,+,E,E], 2→[P1,P2,+,E], 3→[P1,P2,P3,+], 4→[P1..P4,+])
    while (cards.length < 4) {
      cards.push(`<div class="eps-card eps-card-empty" aria-hidden="true"></div>`);
    }

    track.innerHTML = cards.join('');
  }

  async function loadLivePartnerProperties() {
    renderExplorePerfectStay([]);
    try {
      const res = await fetch('/api/public/properties');
      if (!res.ok) return;
      const data = await res.json();
      const props = data.properties || [];
      renderExplorePerfectStay(props);
      if (!props.length) return;
      const sec = $('#livePartnersSection');
      const track = $('#livePartnersTrack');
      if (!sec || !track) return;
      sec.style.display = '';
      track.innerHTML = props.map(p => {
        const price = p.pricing?.promo_active ? p.pricing.promo_price : (p.pricing?.base_price || 0);
        const oldPrice = p.pricing?.promo_active ? p.pricing.base_price : null;
        return `
          <a class="deal-card" href="${p.public_url || '#'}" style="text-decoration:none;color:inherit;">
            <div class="deal-img-wrap">
              <img src="${p.cover_photo || 'assets/hotel.jpg'}" alt="${p.name}" loading="lazy" />
            </div>
            <div class="deal-body">
              <span class="genius-tag">Verified Partner</span>
              ${p.is_available === 0
                ? `<div style="font-size:12px;font-weight:800;color:#ff4d4f;margin-top:4px;">NOT AVAILABLE</div>`
                : `<div style="font-size:12px;font-weight:800;color:#3ddc84;margin-top:4px;">AVAILABLE</div>`}
              <h3 class="deal-title">${p.name}</h3>
              <div class="deal-location">${p.address?.city || ''}, ${p.address?.state || ''}</div>
              ${p.pricing?.promo_active ? `<span class="deal-badge-green">20% Launch Offer</span>` : ''}
              <div class="deal-price-block">
                <span class="deal-nights-label">per night</span>
                ${oldPrice ? `<span class="price-old">${formatMoney(oldPrice)}</span>` : ''}
                <span class="price-new">${formatMoney(price)}</span>
              </div>
            </div>
          </a>
        `;
      }).join('');
    } catch {}
  }

  /* ------------------------------------------------------------------------
     BOOT
     ------------------------------------------------------------------------ */
  renderHeaderState();
  updateSearchSummary();
  renderHomeSections();
  initGlobalEvents();
  refreshSessionAndBookings();
  loadLivePartnerProperties();
})();

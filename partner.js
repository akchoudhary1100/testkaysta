/* ==========================================================================
   KAYSTA.com — Complete Partner Landing, Registration, Shared Owner Login,
   Shared Owner Dashboard & 18-Step Property Onboarding Wizard
   ========================================================================== */

(function () {
  'use strict';

  const root = document.getElementById('partnerRoot');
  const headerNav = document.getElementById('partnerHeaderNav');

  const BED_TYPES_PRIMARY = [
    ['single', 'Single Bed', '90–130 cm wide'],
    ['double', 'Double Bed', '131–150 cm wide'],
    ['large', 'Large Bed (King Size)', '151–180 cm wide'],
    ['extra_large', 'Extra-large Double Bed (Super-King)', '181–210 cm wide'],
  ];
  const BED_TYPES_MORE = [
    ['sofa', 'Sofa bed', 'Variable size'],
    ['bunk', 'Bunk bed', 'Variable size'],
    ['futon', 'Futon bed', 'Variable size'],
    ['other', 'Other bed types', 'Custom sleeping space'],
  ];

  const FACILITIES_CONFIG = [
    { cat: 'general', title: 'General', items: ['Air conditioning', 'Heating', 'Free WiFi', 'Electric vehicle charging station'] },
    { cat: 'cooking', title: 'Cooking and Cleaning', items: ['Kitchen', 'Kitchenette', 'Washing machine'] },
    { cat: 'entertainment', title: 'Entertainment', items: ['Flat-screen TV', 'Swimming pool', 'Private hot tub', 'Minibar', 'Sauna'] },
    { cat: 'outside', title: 'Outside and View', items: ['Balcony', 'Garden view', 'Terrace', 'View'] },
  ];

  const INDIAN_STATES = [
    'Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chhattisgarh','Goa','Gujarat','Haryana',
    'Himachal Pradesh','Jharkhand','Karnataka','Kerala','Madhya Pradesh','Maharashtra','Manipur',
    'Meghalaya','Mizoram','Nagaland','Odisha','Punjab','Rajasthan','Sikkim','Tamil Nadu',
    'Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal','Delhi','Jammu & Kashmir','Ladakh','Puducherry',
  ];

  const state = {
    user: null,
    properties: [],
    notifications: [],
    stats: {},
    defaultCommissionRate: 15,
    defaultTaxRate: 12,
    activePropertyId: null,
    activeProperty: null,
    activeSection: 'overview', // overview | wizard | manage:<tab> | success
    wizardStep: 1, // 1=type, 2=address, 3=beds, 4=facilities, 5=services, 6=rules, 7=details+url, 8=photos, 9=pricing, 10=verification, 11=review
    manageTab: 'dashboard',
    reg: { step: 0, email: '', firstName: '', lastName: '', phoneCode: '+91', phone: '', village: '', city: '', state: '', country: 'India', pincode: '' },
    fireworks: null,
    draftRooms: [],
    openSpaceIdx: 0,
    comparablePrices: null,
  };

  /* ------------------------------------------------------------------------
     HELPERS
     ------------------------------------------------------------------------ */
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtMoney = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
  const slugify = (s) => String(s || '').toLowerCase().trim().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');

  function toast(msg) {
    const t = document.getElementById('partnerToast');
    t.innerHTML = `<div class="p-toast">${esc(msg)}</div>`;
    setTimeout(() => { if (t.firstChild) t.innerHTML = ''; }, 3500);
  }

  function destroyFireworks() {
    if (state.fireworks) {
      state.fireworks.destroy();
      state.fireworks = null;
    }
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
      body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function navigate(path) {
    destroyFireworks();
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    route();
  }

  function checkPwStrength(pw) {
    const p = String(pw || '');
    const rules = {
      len: p.length >= 10,
      upper: /[A-Z]/.test(p),
      lower: /[a-z]/.test(p),
      num: /[0-9]/.test(p),
    };
    let score = Object.values(rules).filter(Boolean).length;
    if (p.length >= 14) score++;
    const label = score >= 4 ? 'Strong' : score === 3 ? 'Good' : score === 2 ? 'Fair' : 'Weak';
    const color = score >= 4 ? '#008234' : score === 3 ? '#006ce4' : score === 2 ? '#d97706' : '#d4111e';
    return { rules, valid: rules.len && rules.upper && rules.lower && rules.num, label, color, pct: Math.min(100, score * 22) };
  }

  function countBedsInObj(beds) {
    return Object.values(beds || {}).reduce((acc, v) => acc + (Number(v) || 0), 0);
  }

  function renderHeader() {
    if (state.user) {
      headerNav.innerHTML = `
        <a href="/" class="btn btn-ghost-light btn-sm">View Website</a>
        <button class="btn btn-ghost-light btn-sm" id="hdrDashBtn">Dashboard</button>
        <button class="btn btn-white btn-sm" id="hdrLogoutBtn">Logout</button>
      `;
      document.getElementById('hdrDashBtn').onclick = () => { state.activeSection = 'overview'; navigate('/hotel-admin/dashboard'); };
      document.getElementById('hdrLogoutBtn').onclick = doLogout;
    } else {
      headerNav.innerHTML = `
        <a href="/" class="btn btn-ghost-light btn-sm">Back to KAYSTA.com</a>
        <button class="btn btn-ghost-light btn-sm" id="hdrLoginBtn">Sign in</button>
        <button class="btn btn-white btn-sm" id="hdrRegBtn">Get started</button>
      `;
      document.getElementById('hdrLoginBtn').onclick = () => navigate('/hotel-admin/login');
      document.getElementById('hdrRegBtn').onclick = () => navigate('/hotel-admin/register');
    }
  }

  async function doLogout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    state.user = null;
    state.properties = [];
    state.activeProperty = null;
    state.activePropertyId = null;
    toast('Signed out securely.');
    navigate('/hotel-admin/login');
  }

  async function refreshDashboard() {
    const data = await api('/api/owner/dashboard');
    state.user = data.user;
    state.properties = data.properties || [];
    state.notifications = data.notifications || [];
    state.stats = data.stats || {};
    state.defaultCommissionRate = data.defaultCommissionRate ?? 15;
    state.defaultTaxRate = data.defaultTaxRate ?? 12;
    if (state.activePropertyId) {
      state.activeProperty = state.properties.find(p => p.id === state.activePropertyId) || null;
    }
    renderHeader();
  }

  /* ------------------------------------------------------------------------
     PRESERVE ORIGINAL HIGH-RESOLUTION IMAGE QUALITY ON UPLOAD (720p–1080p+)
     Only resizes safely if a file exceeds 11.5 MB; otherwise stores exact bytes.
     ------------------------------------------------------------------------ */
  function readImagePreservingQuality(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read image file.'));
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const approxBytes = Math.ceil((dataUrl.length * 3) / 4);
        if (approxBytes <= 11.5 * 1024 * 1024) {
          resolve(dataUrl);
          return;
        }
        // Only apply gentle high-resolution resize if raw file exceeds upload limit
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file.'));
        img.onload = () => {
          const maxW = 2560;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const targetMime = /^image\/(png|webp)$/i.test(file.type) ? file.type : 'image/jpeg';
          resolve(canvas.toDataURL(targetMime, 0.94));
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ------------------------------------------------------------------------
     1. LANDING PAGE: /list-your-property
     ------------------------------------------------------------------------ */
  function renderLanding() {
    root.innerHTML = `
      <section class="lp-hero">
        <div class="lp-hero-inner">
          <div>
            <span class="lp-kicker">KAYSTA.com Partner Programme</span>
            <h1>List your <span>property</span> on KAYSTA.com</h1>
            <p>Reach more guests, manage your property and bookings online, and grow your hospitality business with zero hassle.</p>
            <div style="display:flex;gap:12px;flex-wrap:wrap;">
              <button class="btn btn-white btn-lg" id="lpGetStarted">Get started now</button>
              <button class="btn btn-ghost-light btn-lg" id="lpSignIn">Partner sign in</button>
            </div>
          </div>
          <div class="lp-cta-box">
            <h3>Create a free partner listing</h3>
            <p style="color:var(--p-muted);font-size:13px;">Automatic partner account creation &amp; dedicated management dashboard.</p>
            <ul class="lp-benefits">
              <li>Automatic Owner ID &amp; secure partner dashboard</li>
              <li>Custom public property URL (e.g. /udaipur/meera-palace)</li>
              <li>Real-time bookings, calendar &amp; overbooking protection</li>
              <li>Dynamic pricing, 20% new-property promotion &amp; reports</li>
              <li>24/7 partner support &amp; Super Admin quality verification</li>
            </ul>
            <button class="btn btn-primary btn-full btn-lg" id="lpGetStartedCard">Get started now ›</button>
          </div>
        </div>
      </section>

      <div class="p-container">
        <h2 style="font-size:26px;font-weight:800;margin-bottom:6px;">Everything you need to host like a pro</h2>
        <p style="color:var(--p-muted);">Built for apartments, villas, heritage havelis, hotels, B&amp;Bs and unique stays across India.</p>
        <div class="lp-features-grid">
          <div class="card"><h3>📈 Reach more guests</h3><p style="color:var(--p-muted);margin-top:6px;">Instant visibility on KAYSTA.com search results, SEO-friendly property pages, and XML sitemap indexing.</p></div>
          <div class="card"><h3>🛠️ Manage bookings online</h3><p style="color:var(--p-muted);margin-top:6px;">One shared secure dashboard for all your properties — switch between hotels, manage rates, rooms, and availability effortlessly.</p></div>
          <div class="card"><h3>💰 Grow your business</h3><p style="color:var(--p-muted);margin-top:6px;">Transparent commission breakdown, automated owner earnings reports, and optional 20% launch promotion.</p></div>
        </div>

        <h2 style="font-size:22px;font-weight:700;margin:32px 0 4px;">Properties thriving on KAYSTA.com</h2>
        <div class="lp-photo-grid">
          <img src="/assets/hotel.jpg" alt="Luxury hotel bedroom" />
          <img src="/assets/apartment.jpg" alt="Modern serviced apartment" />
          <img src="/assets/villa.jpg" alt="Private pool villa" />
        </div>
      </div>
    `;
    document.getElementById('lpGetStarted').onclick = () => navigate('/hotel-admin/register');
    document.getElementById('lpGetStartedCard').onclick = () => navigate('/hotel-admin/register');
    document.getElementById('lpSignIn').onclick = () => navigate('/hotel-admin/login');
  }

  /* ------------------------------------------------------------------------
     2. PARTNER REGISTRATION: /hotel-admin/register
     ------------------------------------------------------------------------ */
  function renderRegister() {
    const r = state.reg;
    if (r.step === 0) {
      root.innerHTML = `
        <div class="p-container-sm">
          <div class="card">
            <h1 class="card-title">Create your partner account</h1>
            <p class="card-subtitle">Create an account to list and manage your property.</p>
            <div id="regErr"></div>
            <form id="regEmailForm">
              <div class="form-group">
                <label for="regEmail">Email address</label>
                <input class="form-control" type="email" id="regEmail" required value="${esc(r.email)}" placeholder="owner@yourhotel.com" />
              </div>
              <button class="btn btn-primary btn-full btn-lg" type="submit" id="regEmailBtn">Continue</button>
            </form>
            <p style="text-align:center;margin-top:18px;font-size:13px;color:var(--p-muted);">
              Already have a partner account? <a href="/hotel-admin/login" id="toLoginLink" style="color:var(--p-blue);font-weight:600;">Sign in</a>
            </p>
          </div>
        </div>
      `;
      document.getElementById('toLoginLink').onclick = (e) => { e.preventDefault(); navigate('/hotel-admin/login'); };
      document.getElementById('regEmailForm').onsubmit = async (e) => {
        e.preventDefault();
        const email = document.getElementById('regEmail').value.trim().toLowerCase();
        const btn = document.getElementById('regEmailBtn');
        btn.disabled = true;
        try {
          const check = await api('/api/auth/check-email', { method: 'POST', body: { email } });
          if (check.exists) {
            document.getElementById('regErr').innerHTML = `
              <div class="alert alert-info">
                An account with <strong>${esc(email)}</strong> already exists. Please <a href="/hotel-admin/login" id="dupSignIn" style="color:var(--p-blue);font-weight:700;text-decoration:underline;">sign in</a> to manage or add another property.
              </div>`;
            document.getElementById('dupSignIn').onclick = (ev) => { ev.preventDefault(); navigate('/hotel-admin/login'); };
            btn.disabled = false;
            return;
          }
          r.email = email;
          r.step = 1;
          renderRegister();
        } catch (err) {
          document.getElementById('regErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
          btn.disabled = false;
        }
      };
      return;
    }

    if (r.step === 1) {
      root.innerHTML = `
        <div class="p-container-sm">
          <div class="card">
            <div style="font-size:12px;font-weight:700;color:var(--p-blue);margin-bottom:6px;">STEP 1 OF 2 · CONTACT DETAILS</div>
            <h1 class="card-title">Contact Details</h1>
            <p class="card-subtitle">Your full name and phone number are needed to ensure the security of your KAYSTA.com account.</p>
            <div id="regErr"></div>
            <div class="form-row-2">
              <div class="form-group"><label>First name *</label><input class="form-control" id="rFirst" required value="${esc(r.firstName)}" placeholder="e.g. Rajesh" /></div>
              <div class="form-group"><label>Last name *</label><input class="form-control" id="rLast" required value="${esc(r.lastName)}" placeholder="e.g. Mehta" /></div>
            </div>
            <div class="form-group">
              <label>Phone number *</label>
              <div class="phone-group">
                <select class="form-control" id="rCode"><option value="+91" selected>IN +91</option><option value="+1">US +1</option><option value="+44">UK +44</option><option value="+971">AE +971</option></select>
                <input class="form-control" type="tel" id="rPhone" required value="${esc(r.phone)}" placeholder="98765 43210" />
              </div>
              <div class="form-hint">Used for partner account recovery and important booking notifications.</div>
            </div>

            <div class="form-row-2">
              <div class="form-group"><label>Village / Town *</label><input class="form-control" id="rVillage" required value="${esc(r.village)}" placeholder="e.g. Ambamata" /></div>
              <div class="form-group"><label>City *</label><input class="form-control" id="rCity" required value="${esc(r.city)}" placeholder="e.g. Udaipur" /></div>
            </div>
            <div class="form-row-3">
              <div class="form-group"><label>State *</label>
                <select class="form-control" id="rState" required>
                  <option value="">Select state</option>
                  ${INDIAN_STATES.map(s => `<option value="${s}" ${r.state === s ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
              </div>
              <div class="form-group"><label>Country *</label><input class="form-control" id="rCountry" required value="${esc(r.country || 'India')}" placeholder="India" /></div>
              <div class="form-group"><label>PIN Code *</label><input class="form-control" id="rPin" required maxlength="6" pattern="[1-9][0-9]{5}" value="${esc(r.pincode)}" placeholder="313001" /></div>
            </div>

            <div style="display:flex;gap:10px;">
              <button class="btn btn-outline" id="backToEmailBtn">Back</button>
              <button class="btn btn-primary btn-full" id="step1NextBtn">Next</button>
            </div>
          </div>
        </div>
      `;

      document.getElementById('backToEmailBtn').onclick = () => { r.step = 0; renderRegister(); };
      document.getElementById('step1NextBtn').onclick = () => {
        r.firstName = document.getElementById('rFirst').value.trim();
        r.lastName = document.getElementById('rLast').value.trim();
        r.phoneCode = document.getElementById('rCode').value;
        r.phone = document.getElementById('rPhone').value.trim();
        r.village = document.getElementById('rVillage').value.trim();
        r.city = document.getElementById('rCity').value.trim();
        r.state = document.getElementById('rState').value.trim();
        r.country = document.getElementById('rCountry').value.trim() || 'India';
        r.pincode = document.getElementById('rPin').value.trim();
        if (!r.firstName || !r.lastName) {
          document.getElementById('regErr').innerHTML = `<div class="alert alert-error">Please enter both first and last name.</div>`;
          return;
        }
        const digits = r.phone.replace(/\D/g, '');
        if (digits.length < 7 || digits.length > 15) {
          document.getElementById('regErr').innerHTML = `<div class="alert alert-error">Please enter a valid phone number (7–15 digits).</div>`;
          return;
        }
        if (!r.village || !r.city || !r.state || !r.country) {
          document.getElementById('regErr').innerHTML = `<div class="alert alert-error">Please enter your village/town, city, state, and country.</div>`;
          return;
        }
        if (r.country.toLowerCase() === 'india' && !/^[1-9][0-9]{5}$/.test(r.pincode)) {
          document.getElementById('regErr').innerHTML = `<div class="alert alert-error">Please enter a valid 6-digit Indian PIN code.</div>`;
          return;
        }
        r.step = 2;
        renderRegister();
      };
      return;
    }

    // Step 2: Create Password
    root.innerHTML = `
      <div class="p-container-sm">
        <div class="card">
          <div style="font-size:12px;font-weight:700;color:var(--p-blue);margin-bottom:6px;">STEP 2 OF 2 · SECURITY</div>
          <h1 class="card-title">Create password</h1>
          <p class="card-subtitle">Use a strong password to protect your KAYSTA.com partner account (${esc(r.email)}).</p>
          <div id="regErr"></div>
          <form id="regPwForm">
            <div class="form-group">
              <label>Password</label>
              <div class="pw-wrap">
                <input class="form-control" type="password" id="rPw" required placeholder="Minimum 10 characters" />
                <button type="button" class="pw-toggle" data-toggle="rPw">Show</button>
              </div>
              <div class="pw-meter"><div class="pw-meter-bar" id="pwBar"></div></div>
              <div style="font-size:12px;font-weight:600;" id="pwStrength">Enter a password</div>
              <ul class="pw-rules" id="pwRules">
                <li data-r="len">○ Minimum 10 characters</li>
                <li data-r="upper">○ Uppercase letter</li>
                <li data-r="lower">○ Lowercase letter</li>
                <li data-r="num">○ Number (0–9)</li>
              </ul>
            </div>
            <div class="form-group">
              <label>Confirm password</label>
              <div class="pw-wrap">
                <input class="form-control" type="password" id="rPw2" required placeholder="Re-enter password" />
                <button type="button" class="pw-toggle" data-toggle="rPw2">Show</button>
              </div>
            </div>
            <div style="display:flex;gap:10px;">
              <button type="button" class="btn btn-outline" id="step2Back">Back</button>
              <button type="submit" class="btn btn-primary btn-full" id="createAccBtn">Create account</button>
            </div>
          </form>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-toggle]').forEach(btn => {
      btn.onclick = () => {
        const inp = document.getElementById(btn.getAttribute('data-toggle'));
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
      };
    });
    document.getElementById('step2Back').onclick = () => { r.step = 1; renderRegister(); };
    document.getElementById('rPw').oninput = (e) => {
      const s = checkPwStrength(e.target.value);
      const bar = document.getElementById('pwBar');
      bar.style.width = `${s.pct}%`;
      bar.style.background = s.color;
      document.getElementById('pwStrength').innerHTML = `Strength: <span style="color:${s.color}">${s.label}</span>`;
      Object.entries(s.rules).forEach(([k, ok]) => {
        const li = document.querySelector(`[data-r="${k}"]`);
        if (li) { li.classList.toggle('ok', ok); li.textContent = `${ok ? '✓' : '○'} ${li.textContent.slice(2)}`; }
      });
    };

    const idemKey = `reg-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    document.getElementById('regPwForm').onsubmit = async (e) => {
      e.preventDefault();
      const pw = document.getElementById('rPw').value;
      const pw2 = document.getElementById('rPw2').value;
      if (pw !== pw2) {
        document.getElementById('regErr').innerHTML = `<div class="alert alert-error">Passwords do not match.</div>`;
        return;
      }
      if (!checkPwStrength(pw).valid) {
        document.getElementById('regErr').innerHTML = `<div class="alert alert-error">Please meet all password requirements.</div>`;
        return;
      }
      const btn = document.getElementById('createAccBtn');
      btn.disabled = true;
      btn.textContent = 'Creating account...';
      try {
        const resp = await api('/api/auth/register-owner', {
          method: 'POST',
          headers: { 'X-Idempotency-Key': idemKey },
          body: {
            email: r.email, firstName: r.firstName, lastName: r.lastName,
            phoneCode: r.phoneCode, phone: r.phone,
            village: r.village, city: r.city, state: r.state, country: r.country, pincode: r.pincode,
            password: pw, confirmPassword: pw2,
            idempotencyKey: idemKey,
          },
        });
        state.user = resp.user;
        state.reg = { step: 0, email: '', firstName: '', lastName: '', phoneCode: '+91', phone: '', village: '', city: '', state: '', country: 'India', pincode: '' };
        toast(`Welcome, ${state.user.firstName}! Owner ID: ${state.user.ownerId}`);
        navigate('/hotel-admin/dashboard');
      } catch (err) {
        document.getElementById('regErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
        btn.disabled = false;
        btn.textContent = 'Create account';
      }
    };
  }

  /* ------------------------------------------------------------------------
     3. ONE SHARED HOTEL OWNER LOGIN PAGE: /hotel-admin/login
     ------------------------------------------------------------------------ */
  function renderLogin() {
    root.innerHTML = `
      <div class="p-container-sm">
        <div class="card">
          <h1 class="card-title">Partner sign in</h1>
          <p class="card-subtitle">Sign in using your verified email address or phone number to manage your KAYSTA.com properties.</p>
          <div id="loginErr"></div>
          <form id="loginForm">
            <div class="form-group">
              <label>Email address or phone number</label>
              <input class="form-control" id="loginId" required placeholder="owner@hotel.com or +919876543210" />
            </div>
            <div class="form-group">
              <label>Password</label>
              <div class="pw-wrap">
                <input class="form-control" type="password" id="loginPw" required placeholder="Enter your password" />
                <button type="button" class="pw-toggle" id="loginPwToggle">Show</button>
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;align-items:center;margin-bottom:16px;font-size:13px;">
              <a href="/hotel-admin/forgot-password" id="forgotLink" style="color:var(--p-blue);font-weight:600;">Forgot password?</a>
            </div>
            <button type="submit" class="btn btn-primary btn-full btn-lg" id="loginBtn">Sign in</button>
          </form>
          <p style="text-align:center;margin-top:18px;font-size:13px;color:var(--p-muted);">
            New partner? <a href="/hotel-admin/register" id="toRegLink" style="color:var(--p-blue);font-weight:600;">Create your partner account</a>
          </p>
        </div>
      </div>
    `;
    document.getElementById('forgotLink').onclick = (e) => { e.preventDefault(); navigate('/hotel-admin/forgot-password'); };
    document.getElementById('toRegLink').onclick = (e) => { e.preventDefault(); navigate('/hotel-admin/register'); };
    document.getElementById('loginPwToggle').onclick = () => {
      const inp = document.getElementById('loginPw');
      inp.type = inp.type === 'password' ? 'text' : 'password';
      document.getElementById('loginPwToggle').textContent = inp.type === 'password' ? 'Show' : 'Hide';
    };

    document.getElementById('loginForm').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('loginBtn');
      btn.disabled = true;
      try {
        const resp = await api('/api/auth/login', {
          method: 'POST',
          body: {
            identifier: document.getElementById('loginId').value.trim(),
            password: document.getElementById('loginPw').value,
          },
        });
        state.user = resp.user;
        toast(`Welcome back, ${state.user.firstName}!`);
        navigate('/hotel-admin/dashboard');
      } catch (err) {
        document.getElementById('loginErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
        btn.disabled = false;
      }
    };
  }

  /* ------------------------------------------------------------------------
     4. FORGOT PASSWORD: /hotel-admin/forgot-password
     ------------------------------------------------------------------------ */
  function renderForgotPassword() {
    root.innerHTML = `
      <div class="p-container-sm">
        <div class="card">
          <h1 class="card-title">Reset your password</h1>
          <p class="card-subtitle">Enter your registered email address and phone number to set a new password.</p>
          <div id="fpMsg"></div>
          <form id="fpResetForm">
            <div class="form-group"><label>Registered email address *</label><input class="form-control" type="email" id="fpEmail" required placeholder="owner@hotel.com" /></div>
            <div class="form-group"><label>Registered phone number *</label><input class="form-control" type="tel" id="fpPhone" required placeholder="+919876543210" /></div>
            <div class="form-group"><label>New password (10+ chars, upper, lower, number) *</label><input class="form-control" type="password" id="fpNewPw" required /></div>
            <div class="form-group"><label>Confirm new password *</label><input class="form-control" type="password" id="fpNewPw2" required /></div>
            <button class="btn btn-primary btn-full" type="submit">Update password</button>
          </form>
          <p style="text-align:center;margin-top:16px;font-size:13px;"><a href="/hotel-admin/login" id="fpBackLogin" style="color:var(--p-blue);font-weight:600;">← Back to sign in</a></p>
        </div>
      </div>
    `;
    document.getElementById('fpBackLogin').onclick = (e) => { e.preventDefault(); navigate('/hotel-admin/login'); };
    document.getElementById('fpResetForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/auth/reset-password', {
          method: 'POST',
          body: {
            email: document.getElementById('fpEmail').value.trim(),
            phone: document.getElementById('fpPhone').value.trim(),
            newPassword: document.getElementById('fpNewPw').value,
            confirmPassword: document.getElementById('fpNewPw2').value,
          },
        });
        toast('Password reset successfully! Please sign in.');
        navigate('/hotel-admin/login');
      } catch (err) {
        document.getElementById('fpMsg').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
      }
    };
  }

  /* ------------------------------------------------------------------------
     5. SHARED OWNER DASHBOARD (Overview / New Property Wizard / Manage Property)
     ------------------------------------------------------------------------ */
  async function renderDashboard() {
    await refreshDashboard();
    if (state.activeSection === 'success' && state.activeProperty) {
      return renderSuccessFireworks(state.activeProperty);
    }
    if (state.activeSection === 'notifications') {
      return renderNotificationsPage();
    }
    if (state.activeSection === 'wizard') {
      return renderWizard();
    }
    if (state.activeSection === 'manage' && state.activeProperty) {
      return renderPropertyAdminPanel();
    }
    return renderOwnerOverview();
  }

  async function renderNotificationsPage() {
    const nf = state.notifFilter || 'all';
    const data = await api(`/api/owner/notifications?filter=${encodeURIComponent(nf)}`);
    const list = data.notifications || [];
    const unread = data.unreadCount || 0;
    const total = data.totalCount || 0;

    root.innerHTML = `
      <div class="p-container">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:18px;">
          <div>
            <button class="btn btn-outline btn-sm" id="ntfBackBtn" style="margin-bottom:8px;">← Back to Dashboard</button>
            <h1 style="font-size:26px;font-weight:800;">Notifications ${unread ? `<span class="badge badge-pending">${unread} unread</span>` : ''}</h1>
          </div>
          ${unread ? `<button class="btn btn-primary" id="ntfMarkAllBtn">Mark All as Read</button>` : ''}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;">
          <button class="btn ${nf === 'all' ? 'btn-primary' : 'btn-outline'} btn-sm" data-ntf-filter="all">All (${total})</button>
          <button class="btn ${nf === 'unread' ? 'btn-primary' : 'btn-outline'} btn-sm" data-ntf-filter="unread">Unread (${unread})</button>
          <button class="btn ${nf === 'read' ? 'btn-primary' : 'btn-outline'} btn-sm" data-ntf-filter="read">Read (${Math.max(0, total - unread)})</button>
        </div>
        <div class="card" style="padding:12px 16px;">
          ${list.length ? list.map(n => `
            <div data-ntf-open="${esc(n.id)}|${esc(n.property_id || '')}|${esc(n.link_tab || '')}" style="padding:14px 12px;border-bottom:1px solid rgba(255,255,255,0.08);border-left:3px solid ${n.is_read ? 'transparent' : 'var(--p-yellow)'};background:${n.is_read ? 'transparent' : 'rgba(255,196,0,0.06)'};border-radius:6px;margin-bottom:6px;cursor:${n.property_id ? 'pointer' : 'default'};display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
              <div style="flex:1;min-width:220px;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:15px;">${esc(n.title)}</strong>
                  ${!n.is_read ? `<span class="badge badge-pending" style="font-size:10px;">Unread</span>` : ''}
                  ${n.type ? `<span class="badge badge-draft" style="font-size:10px;">${esc(String(n.type).replace(/_/g, ' '))}</span>` : ''}
                </div>
                <p style="font-size:13.5px;color:var(--p-muted);margin-top:4px;">${esc(n.message)}</p>
                <small style="color:var(--p-muted);opacity:0.85;display:block;margin-top:4px;">${esc(n.created_at_ist || n.created_at)}</small>
              </div>
              <div style="display:flex;gap:6px;">
                ${!n.is_read ? `<button type="button" class="btn btn-outline btn-sm" data-ntf-read="${esc(n.id)}">Mark as Read</button>` : ''}
                ${n.property_id ? `<button type="button" class="btn btn-primary btn-sm" data-ntf-go="${esc(n.property_id)}|${esc(n.link_tab || 'bookings')}|${esc(n.id)}">View Booking</button>` : ''}
              </div>
            </div>
          `).join('') : `<div style="text-align:center;padding:36px 16px;color:var(--p-muted);">No notifications in this view.</div>`}
        </div>
      </div>
    `;

    document.getElementById('ntfBackBtn').onclick = () => { state.activeSection = 'overview'; renderDashboard(); };
    const ma = document.getElementById('ntfMarkAllBtn');
    if (ma) ma.onclick = async () => { await api('/api/owner/notifications/read', { method: 'POST' }); toast('All notifications marked as read.'); renderNotificationsPage(); };
    root.querySelectorAll('[data-ntf-filter]').forEach(btn => {
      btn.onclick = () => { state.notifFilter = btn.getAttribute('data-ntf-filter'); renderNotificationsPage(); };
    });
    root.querySelectorAll('[data-ntf-read]').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        await api(`/api/owner/notifications/${btn.getAttribute('data-ntf-read')}/read`, { method: 'POST' });
        renderNotificationsPage();
      };
    });
    root.querySelectorAll('[data-ntf-go]').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const [pid, tab, nid] = btn.getAttribute('data-ntf-go').split('|');
        try { await api(`/api/owner/notifications/${nid}/read`, { method: 'POST' }); } catch {}
        state.activePropertyId = pid;
        await refreshDashboard();
        if (state.activeProperty) {
          state.activeSection = 'manage';
          state.manageTab = tab === 'cancelled' ? 'cancelled' : 'bookings';
          renderPropertyAdminPanel();
        }
      };
    });
  }

  function renderOwnerOverview() {
    const u = state.user;
    const props = state.properties;
    const unread = state.stats.unreadNotifications ?? state.notifications.filter(n => !n.is_read).length;

    root.innerHTML = `
      <div class="p-container">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:14px;margin-bottom:20px;">
          <div>
            <h1 style="font-size:28px;font-weight:800;">Welcome back, ${esc(u.firstName)}!</h1>
            <p style="color:var(--p-muted);">Owner ID: <strong>${esc(u.ownerId || u.id)}</strong> · Manage your properties, bookings, cancellations, and notifications.</p>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button class="btn btn-outline btn-lg" id="hdrAllNotifsBtn">Notifications ${unread ? `<span class="badge badge-pending">${unread}</span>` : ''}</button>
            <button class="btn btn-primary btn-lg" id="newPropBtn">+ New Property</button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card"><small>Total Properties</small><strong>${state.stats.totalProperties || 0}</strong></div>
          <div class="kpi-card"><small>Total Bookings</small><strong>${state.stats.totalBookings || 0}</strong></div>
          <div class="kpi-card"><small>Confirmed Bookings</small><strong style="color:var(--p-green);">${state.stats.confirmedBookings || 0}</strong></div>
          <div class="kpi-card"><small>Cancelled Bookings</small><strong style="color:var(--p-red);">${state.stats.cancelledBookings || 0}</strong></div>
          <div class="kpi-card"><small>Completed Bookings</small><strong>${state.stats.completedBookings || 0}</strong></div>
          <div class="kpi-card"><small>Pending Refunds</small><strong style="color:var(--p-amber);">${state.stats.pendingRefunds || 0}</strong></div>
          <div class="kpi-card"><small>Completed Refunds</small><strong>${state.stats.completedRefunds || 0}</strong></div>
          <div class="kpi-card"><small>Net Earnings</small><strong style="color:var(--p-green);">${fmtMoney(state.stats.totalEarnings || 0)}</strong></div>
        </div>

        <div class="card" style="margin-bottom:20px;padding:16px 20px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong>Notifications ${unread ? `<span class="badge badge-pending">${unread} new</span>` : ''}</strong>
            ${unread ? `<button class="btn btn-outline btn-sm" id="markReadBtn">Mark all read</button>` : ''}
          </div>
          ${state.notifications.length ? state.notifications.slice(0, 3).map(n => `
            <div style="padding:6px 0;border-top:1px solid rgba(255,255,255,0.08);font-size:13px;">
              <strong>${esc(n.title)}</strong> <small style="color:var(--p-muted);">(${esc(n.created_at_ist || '')})</small> — <span style="color:var(--p-muted);">${esc(n.message)}</span>
            </div>
          `).join('') : `<div style="font-size:13px;color:var(--p-muted);padding:8px 0;">No notifications yet.</div>`}
          <div style="margin-top:12px;">
            <button class="btn btn-outline btn-sm" id="viewAllNotifsBtn">View All Notifications →</button>
          </div>
        </div>

        <h2 style="font-size:20px;font-weight:700;margin-bottom:4px;">Your registered properties</h2>
        ${props.length ? `
          <div class="prop-cards-grid">
            ${props.map(p => `
              <div class="owner-prop-card">
                <img src="${esc(p.cover_photo || '/assets/hotel.jpg')}" alt="${esc(p.name || 'New Property')}" />
                <div class="owner-prop-card-body">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                      <span class="badge badge-${p.status.toLowerCase()}">${esc(p.status.replace(/_/g, ' '))}</span>
                      ${p.is_available === 0
                        ? `<span style="font-size:11px;font-weight:800;color:#ff4d4f;">NOT AVAILABLE</span>`
                        : `<span style="font-size:11px;font-weight:800;color:#3ddc84;">AVAILABLE</span>`}
                    </div>
                    <small style="color:var(--p-muted);font-weight:600;">${esc(p.id)}</small>
                  </div>
                  <h3 style="font-size:18px;margin-top:4px;">${esc(p.name || `Untitled ${p.property_type}`)}</h3>
                  <div style="font-size:13px;color:var(--p-muted);">${esc(p.address?.city ? `${p.address.city}, ${p.address.state}` : 'Address not added yet')}</div>
                  <div style="font-size:13px;margin-top:2px;">
                    Total bookings: <strong>${p.bookings_count || 0}</strong> ·
                    Progress: <strong>${p.is_submitted ? 'Complete' : `Step ${p.current_step} of 6`}</strong>
                  </div>
                  ${p.rejection_reason ? `<div class="alert alert-error" style="padding:8px 10px;font-size:12px;margin:6px 0 0;">Reason: ${esc(p.rejection_reason)}</div>` : ''}
                  <div class="owner-prop-actions">
                    ${p.status === 'DRAFT' || p.status === 'REJECTED' ? `
                      <button class="btn btn-primary btn-sm" data-resume="${esc(p.id)}">${p.status === 'REJECTED' ? 'Fix & Resubmit' : 'Continue registration'}</button>
                    ` : ''}
                    <button class="btn btn-outline btn-sm" data-manage="${esc(p.id)}">Manage Property</button>
                    ${p.status === 'APPROVED' && p.public_url ? `<a class="btn btn-success btn-sm" href="${esc(p.public_url)}" target="_blank">View Website ↗</a>` : ''}
                  </div>
                </div>
              </div>
            `).join('')}
          </div>
        ` : `
          <div class="card" style="text-align:center;padding:44px 20px;">
            <h3>No properties listed yet</h3>
            <p style="color:var(--p-muted);margin:8px 0 18px;">Start your first property listing in just a few guided steps.</p>
            <button class="btn btn-primary btn-lg" id="emptyNewPropBtn">+ List Your First Property</button>
          </div>
        `}
      </div>
    `;

    const startNew = () => {
      state.activePropertyId = null;
      state.activeProperty = null;
      state.activeSection = 'wizard';
      state.wizardStep = 1;
      renderWizard();
    };
    document.getElementById('newPropBtn').onclick = startNew;
    const emptyBtn = document.getElementById('emptyNewPropBtn');
    if (emptyBtn) emptyBtn.onclick = startNew;
    const markBtn = document.getElementById('markReadBtn');
    if (markBtn) markBtn.onclick = async () => { await api('/api/owner/notifications/read', { method: 'POST' }); await refreshDashboard(); renderOwnerOverview(); };
    const openNotifs = () => { state.activeSection = 'notifications'; state.notifFilter = 'all'; renderNotificationsPage(); };
    const van = document.getElementById('viewAllNotifsBtn'); if (van) van.onclick = openNotifs;
    const han = document.getElementById('hdrAllNotifsBtn'); if (han) han.onclick = openNotifs;

    root.querySelectorAll('[data-resume]').forEach(btn => {
      btn.onclick = async () => {
        const pid = btn.getAttribute('data-resume');
        state.activePropertyId = pid;
        await refreshDashboard();
        state.activeSection = 'wizard';
        state.wizardStep = Math.min(11, Math.max(2, (state.activeProperty.current_step || 1) * 1));
        renderWizard();
      };
    });
    root.querySelectorAll('[data-manage]').forEach(btn => {
      btn.onclick = async () => {
        const pid = btn.getAttribute('data-manage');
        state.activePropertyId = pid;
        await refreshDashboard();
        state.activeSection = 'manage';
        state.manageTab = 'dashboard';
        renderPropertyAdminPanel();
      };
    });
  }

  /* ------------------------------------------------------------------------
     6. FULL 18-STEP PROPERTY REGISTRATION WIZARD (6 Progress Stages)
     ------------------------------------------------------------------------ */
  function wizardProgressHtml(stageIdx) {
    const stages = ['Property information', 'Property setup', 'Photos', 'Pricing', 'Partner verification', 'Review and submit'];
    return `
      <div class="wizard-progress">
        <div class="wizard-progress-inner">
          ${stages.map((lbl, i) => {
            const n = i + 1;
            const cls = n < stageIdx ? 'done' : n === stageIdx ? 'active' : '';
            return `<span class="wp-step ${cls}"><span class="num">${n < stageIdx ? '✓' : n}</span>${lbl}</span>`;
          }).join('')}
        </div>
      </div>
    `;
  }

  async function renderWizard() {
    const ws = state.wizardStep;
    const p = state.activeProperty;
    const stageMap = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 3, 9: 4, 10: 5, 11: 6 };
    const progHtml = wizardProgressHtml(stageMap[ws] || 1);

    // Step 1: Select Property Type
    if (ws === 1) {
      const types = [
        ['apartment', 'Apartment', 'Furnished and self-catering accommodation where guests rent the entire place.', '/assets/apartment.jpg'],
        ['homes', 'Homes', 'Properties like villas, holiday homes, cottages and private residences.', '/assets/villa.jpg'],
        ['hotel', 'Hotel, B&Bs, and more', 'Hotels, guest houses, heritage havelis, bed & breakfasts and resorts.', '/assets/hotel.jpg'],
        ['alternative', 'Alternative places', 'Boats, houseboats, mountain chalets, glamping tents and unique stays.', '/assets/kerala.jpg'],
      ];
      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">List your property on KAYSTA.com and start welcoming guests in no time!</h1>
            <p class="card-subtitle">Choose the type of property you want to list.</p>
            <div id="wizErr"></div>
            <div class="type-grid">
              ${types.map(([id, name, desc, img]) => `
                <button type="button" class="type-card ${p?.property_type === id ? 'selected' : ''}" data-pick-type="${id}">
                  <img src="${img}" alt="${name}" />
                  <h3>${name}</h3>
                  <p>${desc}</p>
                </button>
              `).join('')}
            </div>
            <div class="wizard-nav">
              <button class="btn btn-outline" id="wizBackDash">← Back to Dashboard</button>
            </div>
          </div>
        </div>
      `;
      document.getElementById('wizBackDash').onclick = () => { state.activeSection = 'overview'; renderOwnerOverview(); };
      const idemKey = `prop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      root.querySelectorAll('[data-pick-type]').forEach(card => {
        card.onclick = async () => {
          const type = card.getAttribute('data-pick-type');
          try {
            if (!state.activeProperty) {
              const resp = await api('/api/owner/properties', {
                method: 'POST',
                headers: { 'X-Idempotency-Key': idemKey },
                body: { propertyType: type, idempotencyKey: idemKey },
              });
              state.activeProperty = resp.property;
              state.activePropertyId = resp.property.id;
            } else {
              const resp = await api(`/api/owner/properties/${state.activeProperty.id}/type`, { method: 'PUT', body: { propertyType: type } });
              state.activeProperty = resp.property;
            }
            state.wizardStep = 2;
            renderWizard();
          } catch (err) {
            document.getElementById('wizErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
          }
        };
      });
      return;
    }

    // Step 2: Property Information (Address & Google Maps URL)
    if (ws === 2) {
      const a = p.address || {};
      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">Where is your property?</h1>
            <p class="card-subtitle">Property ID: <strong>${esc(p.id)}</strong> · Enter exact location details for guests.</p>
            <div id="wizErr"></div>
            <form id="addrForm">
              <div class="form-group"><label>Full property address *</label><input class="form-control" id="aFull" required value="${esc(a.full_address)}" placeholder="Street, landmark, area" /></div>
              <div class="form-group"><label>Apartment or floor number (optional)</label><input class="form-control" id="aUnit" value="${esc(a.unit_floor)}" placeholder="e.g. Floor 2, Flat 204" /></div>
              <div class="form-row-3">
                <div class="form-group"><label>Country/region</label><input class="form-control" id="aCountry" value="India" readonly /></div>
                <div class="form-group"><label>State *</label>
                  <select class="form-control" id="aState" required>
                    <option value="">Select state</option>
                    ${INDIAN_STATES.map(s => `<option value="${s}" ${a.state === s ? 'selected' : ''}>${s}</option>`).join('')}
                  </select>
                </div>
                <div class="form-group"><label>City *</label><input class="form-control" id="aCity" required value="${esc(a.city)}" placeholder="e.g. Udaipur" /></div>
              </div>
              <div class="form-row-2">
                <div class="form-group"><label>Post code / 6-digit Indian PIN *</label><input class="form-control" id="aPin" required maxlength="6" pattern="[1-9][0-9]{5}" value="${esc(a.pincode)}" placeholder="313001" /></div>
                <div class="form-group"><label>Google Maps location URL</label><input class="form-control" type="url" id="aMaps" value="${esc(a.maps_url)}" placeholder="https://maps.google.com/?q=..." /></div>
              </div>
              <div class="wizard-nav">
                <button type="button" class="btn btn-outline" id="wizPrev">← Back</button>
                <button type="submit" class="btn btn-primary btn-lg">Continue →</button>
              </div>
            </form>
          </div>
        </div>
      `;
      document.getElementById('wizPrev').onclick = () => { state.wizardStep = 1; renderWizard(); };
      document.getElementById('addrForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const resp = await api(`/api/owner/properties/${p.id}/address`, {
            method: 'PUT',
            body: {
              fullAddress: document.getElementById('aFull').value,
              unitFloor: document.getElementById('aUnit').value,
              country: 'India',
              state: document.getElementById('aState').value,
              city: document.getElementById('aCity').value,
              pincode: document.getElementById('aPin').value,
              mapsUrl: document.getElementById('aMaps').value,
            },
          });
          state.activeProperty = resp.property;
          state.draftRooms = JSON.parse(JSON.stringify(resp.property.rooms || []));
          state.wizardStep = 3;
          renderWizard();
        } catch (err) {
          document.getElementById('wizErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
        }
      };
      return;
    }

    // Step 3: Property Setup — Bed Configuration ("Where can people sleep?")
    if (ws === 3) {
      if (!state.draftRooms.length) state.draftRooms = JSON.parse(JSON.stringify(p.rooms || []));
      const isHotel = p.property_type === 'hotel';
      const totalBeds = state.draftRooms.reduce((sum, r) => sum + countBedsInObj(r.beds), 0);

      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">Property Details</h1>
            <p class="card-subtitle">Where can people sleep? Total beds configured: <strong>${totalBeds}</strong></p>
            <div id="wizErr"></div>
            <div id="spacesList">
              ${state.draftRooms.map((rm, idx) => {
                const open = state.openSpaceIdx === idx;
                const bCount = countBedsInObj(rm.beds);
                return `
                  <div class="space-card">
                    <div class="space-header" data-toggle-space="${idx}">
                      <div>
                        <strong>${esc(rm.space_name)}</strong>
                        <div style="font-size:12px;color:var(--p-muted);">${bCount} bed${bCount === 1 ? '' : 's'} ${isHotel ? `· Qty: ${rm.quantity || 1} · Max guests: ${rm.max_guests || 2}` : ''}</div>
                      </div>
                      <div style="display:flex;gap:8px;align-items:center;">
                        ${idx > 0 && (rm.space_type === 'bedroom' || rm.space_type === 'hotel_category') ? `<button type="button" class="btn btn-danger-outline btn-sm" data-del-space="${idx}">Remove</button>` : ''}
                        <span style="font-size:12px;color:var(--p-blue);font-weight:600;">${open ? 'Close ▲' : 'Configure beds ▼'}</span>
                      </div>
                    </div>
                    ${open ? `
                      <div class="space-bed-panel">
                        ${isHotel ? `
                          <div class="form-row-3" style="margin-bottom:12px;">
                            <div class="form-group"><label>Room category name</label><input class="form-control" data-rm-field="space_name" data-idx="${idx}" value="${esc(rm.space_name)}" /></div>
                            <div class="form-group"><label>Rooms available</label><input class="form-control" type="number" min="1" data-rm-field="quantity" data-idx="${idx}" value="${rm.quantity || 1}" /></div>
                            <div class="form-group"><label>Max guests</label><input class="form-control" type="number" min="1" data-rm-field="max_guests" data-idx="${idx}" value="${rm.max_guests || 2}" /></div>
                          </div>
                        ` : ''}
                        ${BED_TYPES_PRIMARY.map(([k, lbl, sub]) => `
                          <div class="bed-row">
                            <div><strong>${lbl}</strong><div style="font-size:11px;color:var(--p-muted);">${sub}</div></div>
                            <div class="stepper">
                              <button type="button" data-bed="${idx}|${k}|-1">−</button>
                              <span>${rm.beds?.[k] || 0}</span>
                              <button type="button" data-bed="${idx}|${k}|1">+</button>
                            </div>
                          </div>
                        `).join('')}
                        <details style="margin-top:10px;">
                          <summary style="cursor:pointer;font-weight:600;color:var(--p-blue);padding:6px 0;">More bed options</summary>
                          ${BED_TYPES_MORE.map(([k, lbl, sub]) => `
                            <div class="bed-row">
                              <div><strong>${lbl}</strong><div style="font-size:11px;color:var(--p-muted);">${sub}</div></div>
                              <div class="stepper">
                                <button type="button" data-bed="${idx}|${k}|-1">−</button>
                                <span>${rm.beds?.[k] || 0}</span>
                                <button type="button" data-bed="${idx}|${k}|1">+</button>
                              </div>
                            </div>
                          `).join('')}
                        </details>
                        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">
                          <button type="button" class="btn btn-outline btn-sm" id="cancelBedsBtn">Cancel changes</button>
                          <button type="button" class="btn btn-primary btn-sm" id="saveBedsBtn">Save room configuration</button>
                        </div>
                      </div>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>

            <button type="button" class="btn btn-outline" id="addSpaceBtn" style="margin-top:8px;">+ ${isHotel ? 'Add Room Category' : 'Add Bedroom'}</button>

            <div class="wizard-nav">
              <button class="btn btn-outline" id="wizPrev">← Back</button>
              <button class="btn btn-primary btn-lg" id="wizBedsContinue">Continue →</button>
            </div>
          </div>
        </div>
      `;

      root.querySelectorAll('[data-toggle-space]').forEach(el => {
        el.onclick = (e) => {
          if (e.target.closest('[data-del-space]')) return;
          const idx = Number(el.getAttribute('data-toggle-space'));
          state.openSpaceIdx = state.openSpaceIdx === idx ? -1 : idx;
          renderWizard();
        };
      });
      root.querySelectorAll('[data-del-space]').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();
          state.draftRooms.splice(Number(btn.getAttribute('data-del-space')), 1);
          state.openSpaceIdx = 0;
          renderWizard();
        };
      });
      root.querySelectorAll('[data-bed]').forEach(btn => {
        btn.onclick = () => {
          const [idxS, key, dS] = btn.getAttribute('data-bed').split('|');
          const rm = state.draftRooms[Number(idxS)];
          if (!rm.beds) rm.beds = {};
          rm.beds[key] = Math.max(0, (rm.beds[key] || 0) + Number(dS));
          renderWizard();
        };
      });
      root.querySelectorAll('[data-rm-field]').forEach(inp => {
        inp.onchange = () => {
          const rm = state.draftRooms[Number(inp.getAttribute('data-idx'))];
          const f = inp.getAttribute('data-rm-field');
          rm[f] = f === 'space_name' ? inp.value : Math.max(1, Number(inp.value) || 1);
        };
      });
      document.getElementById('addSpaceBtn').onclick = () => {
        const count = state.draftRooms.filter(r => r.space_type === (isHotel ? 'hotel_category' : 'bedroom')).length + 1;
        state.draftRooms.push({
          space_name: isHotel ? `Room Category ${count}` : `Bedroom ${count}`,
          space_type: isHotel ? 'hotel_category' : 'bedroom',
          quantity: 1, max_guests: 2, beds: {},
        });
        state.openSpaceIdx = state.draftRooms.length - 1;
        renderWizard();
      };
      const saveRoomsToDb = async () => {
        const resp = await api(`/api/owner/properties/${p.id}/rooms`, { method: 'PUT', body: { rooms: state.draftRooms } });
        state.activeProperty = resp.property;
        state.draftRooms = JSON.parse(JSON.stringify(resp.property.rooms || []));
      };
      const cancelBtn = document.getElementById('cancelBedsBtn');
      if (cancelBtn) cancelBtn.onclick = () => { state.draftRooms = JSON.parse(JSON.stringify(p.rooms || [])); toast('Unsaved changes reverted.'); renderWizard(); };
      const saveBtn = document.getElementById('saveBedsBtn');
      if (saveBtn) saveBtn.onclick = async () => {
        try { await saveRoomsToDb(); toast('Room configuration saved!'); renderWizard(); }
        catch (err) { document.getElementById('wizErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`; }
      };
      document.getElementById('wizPrev').onclick = () => { state.wizardStep = 2; renderWizard(); };
      document.getElementById('wizBedsContinue').onclick = async () => {
        try { await saveRoomsToDb(); state.wizardStep = 4; renderWizard(); }
        catch (err) { document.getElementById('wizErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`; }
      };
      return;
    }

    // Step 4: Facilities
    if (ws === 4) {
      const selected = new Set((p.facilities || []).map(f => f.facility_key));
      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">What can guests use at your place?</h1>
            <p class="card-subtitle">Select all facilities available at your property.</p>
            <form id="facForm">
              ${FACILITIES_CONFIG.map(sec => `
                <div class="fac-section">
                  <h4>${sec.title}</h4>
                  <div class="fac-grid">
                    ${sec.items.map(item => `
                      <label class="check-tile">
                        <input type="checkbox" name="fac" data-cat="${sec.cat}" value="${esc(item)}" ${selected.has(item) ? 'checked' : ''} />
                        <span>${esc(item)}</span>
                      </label>
                    `).join('')}
                  </div>
                </div>
              `).join('')}
              <div class="wizard-nav">
                <button type="button" class="btn btn-outline" id="wizPrev">← Back</button>
                <button type="submit" class="btn btn-primary btn-lg">Continue →</button>
              </div>
            </form>
          </div>
        </div>
      `;
      document.getElementById('wizPrev').onclick = () => { state.wizardStep = 3; renderWizard(); };
      document.getElementById('facForm').onsubmit = async (e) => {
        e.preventDefault();
        const facs = Array.from(root.querySelectorAll('input[name="fac"]:checked')).map(el => ({ key: el.value, category: el.getAttribute('data-cat') }));
        const resp = await api(`/api/owner/properties/${p.id}/facilities`, { method: 'PUT', body: { facilities: facs } });
        state.activeProperty = resp.property;
        state.wizardStep = 5;
        renderWizard();
      };
      return;
    }

    // Step 5: Services (Breakfast & Parking)
    if (ws === 5) {
      const sv = p.services || { breakfast_served: 0, parking_type: 'none', parking_charge: 0 };
      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">Services at your property</h1>
            <p class="card-subtitle">Let guests know about breakfast and parking options.</p>
            <form id="srvForm">
              <div class="form-group">
                <label>Do you serve guests breakfast?</label>
                <div class="form-row-2">
                  <label class="check-tile"><input type="radio" name="brk" value="1" ${sv.breakfast_served ? 'checked' : ''} /> Yes</label>
                  <label class="check-tile"><input type="radio" name="brk" value="0" ${!sv.breakfast_served ? 'checked' : ''} /> No</label>
                </div>
              </div>
              <div class="form-group">
                <label>Is parking available to guests?</label>
                <div class="form-row-3">
                  <label class="check-tile"><input type="radio" name="park" value="free" ${sv.parking_type === 'free' ? 'checked' : ''} /> Yes, free</label>
                  <label class="check-tile"><input type="radio" name="park" value="paid" ${sv.parking_type === 'paid' ? 'checked' : ''} /> Yes, paid</label>
                  <label class="check-tile"><input type="radio" name="park" value="none" ${sv.parking_type === 'none' ? 'checked' : ''} /> No</label>
                </div>
              </div>
              <div class="form-group ${sv.parking_type === 'paid' ? '' : 'hidden'}" id="parkChargeWrap">
                <label>Parking charge per day (INR)</label>
                <input class="form-control" type="number" min="0" id="parkCharge" value="${sv.parking_charge || 0}" />
              </div>
              <div class="wizard-nav">
                <button type="button" class="btn btn-outline" id="wizPrev">← Back</button>
                <button type="submit" class="btn btn-primary btn-lg">Continue →</button>
              </div>
            </form>
          </div>
        </div>
      `;
      root.querySelectorAll('input[name="park"]').forEach(r => {
        r.onchange = () => document.getElementById('parkChargeWrap').classList.toggle('hidden', r.value !== 'paid' || !r.checked);
      });
      document.getElementById('wizPrev').onclick = () => { state.wizardStep = 4; renderWizard(); };
      document.getElementById('srvForm').onsubmit = async (e) => {
        e.preventDefault();
        const breakfastServed = root.querySelector('input[name="brk"]:checked')?.value === '1';
        const parkingType = root.querySelector('input[name="park"]:checked')?.value || 'none';
        const parkingCharge = Number(document.getElementById('parkCharge')?.value || 0);
        const resp = await api(`/api/owner/properties/${p.id}/services`, { method: 'PUT', body: { breakfastServed, parkingType, parkingCharge } });
        state.activeProperty = resp.property;
        state.wizardStep = 6;
        renderWizard();
      };
      return;
    }

    // Step 6: House Rules
    if (ws === 6) {
      const hr = p.houseRules || { smoking_allowed: 0, parties_allowed: 0, pets_allowed: 'no', check_in_time: '14:00', check_out_time: '11:00' };
      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">House rules</h1>
            <p class="card-subtitle">Set clear expectations for guests before they book.</p>
            <form id="hrForm">
              <div class="fac-grid" style="margin-bottom:16px;">
                <label class="check-tile"><input type="checkbox" id="hrSmoke" ${hr.smoking_allowed ? 'checked' : ''} /> Smoking allowed</label>
                <label class="check-tile"><input type="checkbox" id="hrParty" ${hr.parties_allowed ? 'checked' : ''} /> Parties/events allowed</label>
              </div>
              <div class="form-group">
                <label>Do you allow pets?</label>
                <div class="form-row-3">
                  <label class="check-tile"><input type="radio" name="pets" value="yes" ${hr.pets_allowed === 'yes' ? 'checked' : ''} /> Yes</label>
                  <label class="check-tile"><input type="radio" name="pets" value="request" ${hr.pets_allowed === 'request' ? 'checked' : ''} /> Upon request</label>
                  <label class="check-tile"><input type="radio" name="pets" value="no" ${hr.pets_allowed === 'no' ? 'checked' : ''} /> No</label>
                </div>
              </div>
              <div class="form-row-2">
                <div class="form-group"><label>Check-in time</label><input class="form-control" type="time" id="hrIn" value="${esc(hr.check_in_time || '14:00')}" /></div>
                <div class="form-group"><label>Check-out time</label><input class="form-control" type="time" id="hrOut" value="${esc(hr.check_out_time || '11:00')}" /></div>
              </div>
              <div class="wizard-nav">
                <button type="button" class="btn btn-outline" id="wizPrev">← Back</button>
                <button type="submit" class="btn btn-primary btn-lg">Continue →</button>
              </div>
            </form>
          </div>
        </div>
      `;
      document.getElementById('wizPrev').onclick = () => { state.wizardStep = 5; renderWizard(); };
      document.getElementById('hrForm').onsubmit = async (e) => {
        e.preventDefault();
        const resp = await api(`/api/owner/properties/${p.id}/house-rules`, {
          method: 'PUT',
          body: {
            smokingAllowed: document.getElementById('hrSmoke').checked,
            partiesAllowed: document.getElementById('hrParty').checked,
            petsAllowed: root.querySelector('input[name="pets"]:checked')?.value || 'no',
            checkInTime: document.getElementById('hrIn').value,
            checkOutTime: document.getElementById('hrOut').value,
          },
        });
        state.activeProperty = resp.property;
        state.wizardStep = 7;
        renderWizard();
      };
      return;
    }

    // Step 7: Property Name & Custom Property URL
    if (ws === 7) {
      const citySlug = slugify(p.address?.city || 'india');
      const curSlug = p.slug || slugify(p.name || '');
      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">What's the name of your place?</h1>
            <p class="card-subtitle">This name and custom URL will appear on KAYSTA.com after approval.</p>
            <div id="wizErr"></div>
            <form id="detForm">
              <div class="form-group"><label>Property name / Hotel name *</label><input class="form-control" id="pName" required value="${esc(p.name)}" placeholder="e.g. Grand Heritage Hotel" /></div>
              <div class="form-group"><label>Property description (optional)</label><textarea class="form-control" id="pDesc" rows="3" placeholder="Tell guests what makes your property special...">${esc(p.description)}</textarea></div>
              <div class="form-group">
                <label>Custom Property URL (optional)</label>
                <input class="form-control" id="pSlug" value="${esc(curSlug)}" placeholder="e.g. my-dream-hotel" />
                <div class="url-preview-box" id="urlPreview">https://kaysta.com/${esc(citySlug)}/${esc(curSlug || 'your-property')}</div>
                <div id="slugStatus" class="form-hint">Lowercase letters, numbers, and hyphens only. Leave empty to auto-generate.</div>
              </div>
              <div class="wizard-nav">
                <button type="button" class="btn btn-outline" id="wizPrev">← Back</button>
                <button type="submit" class="btn btn-primary btn-lg">Continue →</button>
              </div>
            </form>
          </div>
        </div>
      `;
      let slugTimer = null;
      const updatePreview = () => {
        const rawSlug = document.getElementById('pSlug').value || document.getElementById('pName').value;
        const clean = slugify(rawSlug);
        document.getElementById('urlPreview').textContent = `https://kaysta.com/${citySlug}/${clean || 'your-property'}`;
        clearTimeout(slugTimer);
        if (!clean) return;
        slugTimer = setTimeout(async () => {
          try {
            const res = await api(`/api/slug/check?city=${encodeURIComponent(p.address?.city || 'india')}&slug=${encodeURIComponent(clean)}&excludeId=${encodeURIComponent(p.id)}`);
            document.getElementById('slugStatus').innerHTML = res.available
              ? `<span style="color:var(--p-green);font-weight:700;">✓ Available! ${esc(res.path)}</span>`
              : `<span style="color:var(--p-red);font-weight:700;">${esc(res.reason)}</span>`;
          } catch {}
        }, 300);
      };
      document.getElementById('pName').oninput = () => { if (!document.getElementById('pSlug').value) updatePreview(); };
      document.getElementById('pSlug').oninput = updatePreview;
      document.getElementById('wizPrev').onclick = () => { state.wizardStep = 6; renderWizard(); };
      document.getElementById('detForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const resp = await api(`/api/owner/properties/${p.id}/details`, {
            method: 'PUT',
            body: {
              name: document.getElementById('pName').value.trim(),
              description: document.getElementById('pDesc').value.trim(),
              customSlug: slugify(document.getElementById('pSlug').value || document.getElementById('pName').value),
              city: p.address?.city || 'india',
            },
          });
          state.activeProperty = resp.property;
          state.wizardStep = 8;
          renderWizard();
        } catch (err) {
          document.getElementById('wizErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
        }
      };
      return;
    }

    // Step 8: Property Photos (Drag & Drop + Compression + Cover + Reorder)
    if (ws === 8) {
      const photos = p.photos || [];
      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">Show guests what your property looks like</h1>
            <p class="card-subtitle">Upload at least 1 high-resolution photo (JPG, PNG, or WEBP). Original 720p–1080p+ quality is preserved.</p>
            <div id="wizErr"></div>
            <div class="dropzone" id="dropzone">
              <div style="font-size:32px;margin-bottom:6px;">📸</div>
              <strong>Drag &amp; drop photos here, or click to select</strong>
              <div style="font-size:12px;color:var(--p-muted);margin-top:4px;">Multiple uploads supported · Original clarity preserved · Max 12 MB each</div>
              <input type="file" id="photoFileInput" accept="image/jpeg,image/png,image/webp" multiple class="hidden" />
            </div>
            <div id="uploadProg" style="margin-top:10px;font-size:13px;color:var(--p-blue);font-weight:600;"></div>
            <div class="photo-grid">
              ${photos.map((ph, idx) => `
                <div class="photo-item ${ph.is_cover ? 'cover' : ''}">
                  ${ph.is_cover ? `<span class="photo-badge">Cover Photo</span>` : ''}
                  <img src="${esc(ph.file_path)}" alt="Property photo" />
                  <div class="photo-actions">
                    ${!ph.is_cover ? `<button type="button" class="btn btn-outline btn-sm" data-set-cover="${esc(ph.id)}">Set cover</button>` : `<span style="font-size:11px;color:var(--p-green);font-weight:700;">Main photo</span>`}
                    <div style="display:flex;gap:4px;">
                      ${idx > 0 ? `<button type="button" class="btn btn-outline btn-sm" data-move="${idx}|-1">←</button>` : ''}
                      ${idx < photos.length - 1 ? `<button type="button" class="btn btn-outline btn-sm" data-move="${idx}|1">→</button>` : ''}
                      <button type="button" class="btn btn-danger-outline btn-sm" data-del-photo="${esc(ph.id)}">×</button>
                    </div>
                  </div>
                </div>
              `).join('')}
            </div>
            <div class="wizard-nav">
              <button type="button" class="btn btn-outline" id="wizPrev">← Back</button>
              <button type="button" class="btn btn-primary btn-lg" id="wizPhotosContinue" ${!photos.length ? 'disabled' : ''}>Continue →</button>
            </div>
          </div>
        </div>
      `;

      const dz = document.getElementById('dropzone');
      const fi = document.getElementById('photoFileInput');
      dz.onclick = () => fi.click();
      dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('dragover'); };
      dz.ondragleave = () => dz.classList.remove('dragover');
      dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('dragover'); handleFiles(e.dataTransfer.files); };
      fi.onchange = () => handleFiles(fi.files);

      async function handleFiles(fileList) {
        const files = Array.from(fileList || []).filter(f => /^image\/(jpeg|jpg|png|webp)$/i.test(f.type));
        if (!files.length) return;
        const prog = document.getElementById('uploadProg');
        for (let i = 0; i < files.length; i++) {
          prog.textContent = `Uploading original quality ${i + 1} of ${files.length}...`;
          try {
            const dataUrl = await readImagePreservingQuality(files[i]);
            const resp = await api(`/api/owner/properties/${p.id}/photos`, { method: 'POST', body: { dataUrl, name: files[i].name } });
            state.activeProperty = resp.property;
          } catch (err) {
            document.getElementById('wizErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
          }
        }
        prog.textContent = '';
        renderWizard();
      }

      root.querySelectorAll('[data-set-cover]').forEach(btn => {
        btn.onclick = async () => {
          const resp = await api(`/api/owner/properties/${p.id}/photos/order`, {
            method: 'PUT', body: { order: photos.map(x => x.id), coverPhotoId: btn.getAttribute('data-set-cover') },
          });
          state.activeProperty = resp.property;
          renderWizard();
        };
      });
      root.querySelectorAll('[data-move]').forEach(btn => {
        btn.onclick = async () => {
          const [idxS, dS] = btn.getAttribute('data-move').split('|');
          const arr = photos.map(x => x.id);
          const i = Number(idxS), j = i + Number(dS);
          [arr[i], arr[j]] = [arr[j], arr[i]];
          const resp = await api(`/api/owner/properties/${p.id}/photos/order`, { method: 'PUT', body: { order: arr } });
          state.activeProperty = resp.property;
          renderWizard();
        };
      });
      root.querySelectorAll('[data-del-photo]').forEach(btn => {
        btn.onclick = async () => {
          const resp = await api(`/api/owner/properties/${p.id}/photos/${btn.getAttribute('data-del-photo')}`, { method: 'DELETE' });
          state.activeProperty = resp.property;
          renderWizard();
        };
      });
      document.getElementById('wizPrev').onclick = () => { state.wizardStep = 7; renderWizard(); };
      document.getElementById('wizPhotosContinue').onclick = () => { state.wizardStep = 9; renderWizard(); };
      return;
    }

    // Step 9: Property Pricing + Comparable DB Range + Commission + 20% Promo
    if (ws === 9) {
      if (!state.comparablePrices) {
        try { state.comparablePrices = await api(`/api/owner/comparable-prices?excludeId=${encodeURIComponent(p.id)}`); }
        catch { state.comparablePrices = { available: false }; }
      }
      const pr = p.pricing || { base_price: 250, promo_enabled: 0, tax_rate: state.defaultTaxRate };
      const commRate = p.commission_rate ?? state.defaultCommissionRate;
      const cp = state.comparablePrices;

      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">Price per night</h1>
            <p class="card-subtitle"><strong>What if I'm not sure about my price?</strong> Don't worry, you can always change it later. You can even set weekend, midweek and seasonal prices.</p>
            <div id="wizErr"></div>

            ${cp && cp.available ? `
              <div style="font-size:13px;font-weight:700;color:var(--p-yellow);">Similar property prices on KAYSTA.com (${cp.count} live properties)</div>
              <div class="comp-grid">
                <div class="comp-card"><small>Minimum</small><strong>${fmtMoney(cp.min)}</strong></div>
                <div class="comp-card"><small>Median</small><strong>${fmtMoney(cp.median)}</strong></div>
                <div class="comp-card"><small>Maximum</small><strong>${fmtMoney(cp.max)}</strong></div>
              </div>
            ` : ''}

            <form id="priceForm">
              <div class="form-group">
                <label>Price guests pay per night (INR) *</label>
                <input class="form-control" type="number" min="50" step="1" id="prBase" required value="${pr.base_price > 0 ? pr.base_price : ''}" placeholder="e.g. 250" />
              </div>

              <div class="calc-box" id="priceCalcBox"></div>

              <div class="card" style="margin-top:16px;background:var(--p-blue-soft);border-color:var(--p-blue-border);box-shadow:none;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
                  <div>
                    <h3 style="font-size:16px;color:var(--p-yellow);">Get guests' attention with a 20% discount</h3>
                    <p style="font-size:13px;color:var(--p-muted);margin-top:4px;">Give 20% off on your first 3 bookings or 90 days, whichever comes first.</p>
                    <div id="promoPreview" style="margin-top:8px;font-size:13px;font-weight:700;color:var(--p-green);"></div>
                  </div>
                  <label style="display:flex;align-items:center;gap:8px;cursor:pointer;white-space:nowrap;">
                    <input type="checkbox" id="promoToggle" ${pr.promo_enabled ? 'checked' : ''} style="width:19px;height:19px;accent-color:var(--p-blue);" />
                    <strong>Enable</strong>
                  </label>
                </div>
              </div>

              <div class="wizard-nav">
                <button type="button" class="btn btn-outline" id="wizPrev">← Back</button>
                <button type="submit" class="btn btn-primary btn-lg">Continue →</button>
              </div>
            </form>
          </div>
        </div>
      `;

      const updateCalc = () => {
        const base = Math.max(0, Number(document.getElementById('prBase').value) || 0);
        const comm = Math.round(base * commRate) / 100;
        const earn = Math.round((base - comm) * 100) / 100;
        const tax = Math.round(base * (state.defaultTaxRate / 100) * 100) / 100;
        const promoOn = document.getElementById('promoToggle').checked;
        document.getElementById('priceCalcBox').innerHTML = `
          <div class="calc-line"><span>Guest price (before tax)</span><strong>${fmtMoney(base)}</strong></div>
          <div class="calc-line"><span>Estimated guest taxes (${state.defaultTaxRate}%)</span><span>${fmtMoney(tax)}</span></div>
          <div class="calc-line"><span>KAYSTA.com commission (${commRate}%)</span><span style="color:var(--p-red);">− ${fmtMoney(comm)}</span></div>
          <div class="calc-line total"><span>Owner earnings before other deductions</span><span style="color:var(--p-green);">${fmtMoney(earn)}</span></div>
        `;
        document.getElementById('promoPreview').textContent = (promoOn && base > 0)
          ? `Original: ${fmtMoney(base)} → Promotional price: ${fmtMoney(Math.round(base * 0.8 * 100) / 100)}`
          : '';
      };
      document.getElementById('prBase').oninput = updateCalc;
      document.getElementById('promoToggle').onchange = updateCalc;
      updateCalc();

      document.getElementById('wizPrev').onclick = () => { state.wizardStep = 8; renderWizard(); };
      document.getElementById('priceForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const resp = await api(`/api/owner/properties/${p.id}/pricing`, {
            method: 'PUT',
            body: { basePrice: Number(document.getElementById('prBase').value), promoEnabled: document.getElementById('promoToggle').checked },
          });
          state.activeProperty = resp.property;
          state.wizardStep = 10;
          renderWizard();
        } catch (err) {
          document.getElementById('wizErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
        }
      };
      return;
    }

    // Step 10: Partner / Owner Verification
    if (ws === 10) {
      const v = p.verification || {};
      root.innerHTML = `${progHtml}
        <div class="p-container-md">
          <div class="card">
            <h1 class="card-title">Partner / Owner Verification</h1>
            <p class="card-subtitle">Your personal phone, date of birth, and village remain strictly private and are never shown on the public website.</p>
            <div id="wizErr"></div>
            <form id="verForm">
              <div class="form-row-2">
                <div class="form-group"><label>First name *</label><input class="form-control" id="vFirst" required value="${esc(v.first_name || state.user.firstName)}" /></div>
                <div class="form-group"><label>Last name *</label><input class="form-control" id="vLast" required value="${esc(v.last_name || state.user.lastName)}" /></div>
              </div>
              <div class="form-row-2">
                <div class="form-group">
                  <label>Owner's personal phone (Private) *</label>
                  <input class="form-control" type="tel" id="vPrivPhone" required value="${esc(v.private_phone || state.user.phone)}" />
                  <div class="form-hint">Only visible to you and KAYSTA.com Super Admin.</div>
                </div>
                <div class="form-group">
                  <label>Hotel / Property customer care number (Public) *</label>
                  <input class="form-control" type="tel" id="vCarePhone" required value="${esc(v.customer_care_phone || '')}" placeholder="+91 294 241 8899" />
                  <div class="form-hint">Displayed publicly with a "Call Now" button.</div>
                </div>
              </div>
              <div class="form-group">
                <label>Public business email (Optional)</label>
                <input class="form-control" type="email" id="vBizEmail" value="${esc(v.public_business_email || '')}" placeholder="reservations@yourhotel.com (leave blank to hide email button)" />
                <div class="form-hint">Separate from your private login email. Shown only in the "Contact property" section.</div>
              </div>
              <div class="form-row-2">
                <div class="form-group"><label>Date of birth (Private) *</label><input class="form-control" type="date" id="vDob" required value="${esc(v.dob || '')}" /></div>
                <div class="form-group"><label>Owner's village (Private) *</label><input class="form-control" id="vVillage" required value="${esc(v.village || '')}" /></div>
              </div>
              <div class="form-row-2">
                <div class="form-group"><label>City *</label><input class="form-control" id="vCity" required value="${esc(v.city || p.address?.city || '')}" /></div>
                <div class="form-group"><label>State *</label><input class="form-control" id="vState" required value="${esc(v.state || p.address?.state || '')}" /></div>
              </div>
              <label class="check-tile" style="margin-top:6px;">
                <input type="checkbox" id="vConsent" ${v.consent_accepted ? 'checked' : ''} required />
                <span style="font-size:13px;">I confirm all details are accurate and accept KAYSTA.com's Partner Privacy Policy &amp; Terms.</span>
              </label>
              <div class="wizard-nav">
                <button type="button" class="btn btn-outline" id="wizPrev">← Back</button>
                <button type="submit" class="btn btn-primary btn-lg">Complete verification →</button>
              </div>
            </form>
          </div>
        </div>
      `;
      document.getElementById('wizPrev').onclick = () => { state.wizardStep = 9; renderWizard(); };
      document.getElementById('verForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const resp = await api(`/api/owner/properties/${p.id}/verification`, {
            method: 'PUT',
            body: {
              firstName: document.getElementById('vFirst').value.trim(),
              lastName: document.getElementById('vLast').value.trim(),
              privatePhone: document.getElementById('vPrivPhone').value.trim(),
              customerCarePhone: document.getElementById('vCarePhone').value.trim(),
              publicBusinessEmail: document.getElementById('vBizEmail').value.trim(),
              dob: document.getElementById('vDob').value,
              village: document.getElementById('vVillage').value.trim(),
              city: document.getElementById('vCity').value.trim(),
              state: document.getElementById('vState').value.trim(),
              consentAccepted: document.getElementById('vConsent').checked,
            },
          });
          state.activeProperty = resp.property;
          state.wizardStep = 11;
          renderWizard();
        } catch (err) {
          document.getElementById('wizErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
        }
      };
      return;
    }

    // Step 11: Review and Submit Property
    const totBeds = (p.rooms || []).reduce((s, r) => s + countBedsInObj(r.beds), 0);
    root.innerHTML = `${progHtml}
      <div class="p-container-md">
        <div class="card">
          <h1 class="card-title">Review and submit</h1>
          <p class="card-subtitle">Check every detail before submitting <strong>${esc(p.name)}</strong> for KAYSTA.com approval.</p>
          <div id="wizErr"></div>

          <div class="review-section"><div><h4>Property Type &amp; Name</h4><p>${esc(p.property_type)} · <strong>${esc(p.name)}</strong></p></div><button class="btn btn-outline btn-sm" data-edit-step="7">Edit</button></div>
          <div class="review-section"><div><h4>Address &amp; Map</h4><p>${esc(p.address?.full_address)}, ${esc(p.address?.city)}, ${esc(p.address?.state)} – ${esc(p.address?.pincode)}</p>${p.address?.maps_url ? `<small><a href="${esc(p.address.maps_url)}" target="_blank" style="color:var(--p-blue);">Open Google Maps ↗</a></small>` : ''}</div><button class="btn btn-outline btn-sm" data-edit-step="2">Edit</button></div>
          <div class="review-section"><div><h4>Custom URL</h4><p><code>https://kaysta.com${esc(p.public_url || '')}</code></p></div><button class="btn btn-outline btn-sm" data-edit-step="7">Edit</button></div>
          <div class="review-section"><div><h4>Rooms &amp; Beds</h4><p>${(p.rooms || []).length} space(s) · ${totBeds} total bed(s)</p></div><button class="btn btn-outline btn-sm" data-edit-step="3">Edit</button></div>
          <div class="review-section"><div><h4>Facilities &amp; Services</h4><p>${(p.facilities || []).map(f => esc(f.facility_key)).join(', ') || 'None selected'} · Breakfast: ${p.services?.breakfast_served ? 'Yes' : 'No'} · Parking: ${esc(p.services?.parking_type || 'none')}</p></div><button class="btn btn-outline btn-sm" data-edit-step="4">Edit</button></div>
          <div class="review-section"><div><h4>House Rules</h4><p>Smoking: ${p.houseRules?.smoking_allowed ? 'Yes' : 'No'} · Parties: ${p.houseRules?.parties_allowed ? 'Yes' : 'No'} · Pets: ${esc(p.houseRules?.pets_allowed)} · Check-in ${esc(p.houseRules?.check_in_time)} / Check-out ${esc(p.houseRules?.check_out_time)}</p></div><button class="btn btn-outline btn-sm" data-edit-step="6">Edit</button></div>
          <div class="review-section"><div><h4>Photos</h4><p>${(p.photos || []).length} photo(s) uploaded</p></div><button class="btn btn-outline btn-sm" data-edit-step="8">Edit</button></div>
          <div class="review-section"><div><h4>Pricing &amp; Promotion</h4><p><strong>${fmtMoney(p.pricing?.base_price)}</strong> / night · Commission ${p.pricing?.commission_rate}% · 20% Promo: ${p.pricing?.promo_enabled ? 'Enabled' : 'Disabled'}</p></div><button class="btn btn-outline btn-sm" data-edit-step="9">Edit</button></div>
          <div class="review-section"><div><h4>Partner Verification</h4><p>Public Care: ${esc(p.verification?.customer_care_phone)} · Status: <span class="badge badge-pending">Ready for review</span></p></div><button class="btn btn-outline btn-sm" data-edit-step="10">Edit</button></div>

          <div class="wizard-nav">
            <button type="button" class="btn btn-outline" id="wizPrev">← Back</button>
            <button type="button" class="btn btn-success btn-lg" id="finalSubmitBtn">Complete Property Registration</button>
          </div>
        </div>
      </div>
    `;
    root.querySelectorAll('[data-edit-step]').forEach(btn => {
      btn.onclick = () => { state.wizardStep = Number(btn.getAttribute('data-edit-step')); renderWizard(); };
    });
    document.getElementById('wizPrev').onclick = () => { state.wizardStep = 10; renderWizard(); };
    document.getElementById('finalSubmitBtn').onclick = async () => {
      const btn = document.getElementById('finalSubmitBtn');
      btn.disabled = true;
      btn.textContent = 'Submitting...';
      try {
        const resp = await api(`/api/owner/properties/${p.id}/submit`, { method: 'POST' });
        state.activeProperty = resp.property;
        state.activeSection = 'success';
        renderSuccessFireworks(resp.property);
      } catch (err) {
        document.getElementById('wizErr').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
        btn.disabled = false;
        btn.textContent = 'Complete Property Registration';
      }
    };
  }

  /* ------------------------------------------------------------------------
     7. REGISTRATION SUCCESS PAGE + 15-SECOND CINEMATIC FIREWORKS
     ------------------------------------------------------------------------ */
  function renderSuccessFireworks(p) {
    root.innerHTML = `
      <section class="success-stage">
        <canvas class="fireworks-canvas" id="fwCanvas"></canvas>
        <div class="success-card">
          <div style="font-size:48px;margin-bottom:6px;">🎆</div>
          <h1>Congratulations!</h1>
          <p style="font-size:15px;color:var(--p-muted);">Your property has been successfully registered on KAYSTA.com. Our team will review your property before publishing it.</p>
          <div class="success-meta">
            <div><span>Owner name</span><strong>${esc(state.user.firstName)} ${esc(state.user.lastName)}</strong></div>
            <div><span>Property name</span><strong>${esc(p.name)}</strong></div>
            <div><span>Property ID</span><strong>${esc(p.id)}</strong></div>
            <div><span>Login ID</span><strong>${esc(state.user.email)}</strong></div>
            <div><span>Approval status</span><span class="badge badge-pending_approval">Pending Approval</span></div>
          </div>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:16px;">
            <button class="btn btn-primary" id="succDashBtn">Go to Hotel Admin Panel</button>
            <button class="btn btn-outline" id="succManageBtn">Manage Your Property</button>
            <button class="btn btn-outline" id="succAddBtn">Add Another Property</button>
          </div>
          <div style="margin-top:14px;font-size:12px;color:var(--p-muted);">
            <label style="cursor:pointer;display:inline-flex;align-items:center;gap:6px;">
              <input type="checkbox" id="fwLoopToggle" /> Loop fireworks continuously
            </label>
          </div>
        </div>
      </section>
    `;
    const canvas = document.getElementById('fwCanvas');
    state.fireworks = new window.KaystaFireworks(canvas, { loop: false });
    state.fireworks.start();

    document.getElementById('fwLoopToggle').onchange = (e) => state.fireworks?.setLoop(e.target.checked);
    document.getElementById('succDashBtn').onclick = () => { destroyFireworks(); state.activeSection = 'overview'; renderDashboard(); };
    document.getElementById('succManageBtn').onclick = () => { destroyFireworks(); state.activeSection = 'manage'; state.manageTab = 'dashboard'; renderPropertyAdminPanel(); };
    document.getElementById('succAddBtn').onclick = () => { destroyFireworks(); state.activeProperty = null; state.activePropertyId = null; state.activeSection = 'wizard'; state.wizardStep = 1; renderWizard(); };
  }

  /* ------------------------------------------------------------------------
     8. SEPARATE PROPERTY ADMIN VIEW (inside ONE shared Owner Dashboard!)
     ------------------------------------------------------------------------ */
  async function renderPropertyAdminPanel() {
    const p = state.activeProperty;
    const tabs = [
      ['dashboard', 'Dashboard'],
      ['info', 'Property Information'],
      ['rooms', 'Manage Rooms & Beds'],
      ['photos', 'Photos & Gallery'],
      ['facilities', 'Facilities & Rules'],
      ['bookings', 'Bookings & Guests'],
      ['cancelled', 'Cancelled Bookings'],
      ['notifications', 'Notifications'],
      ['availability', 'Rates & Availability'],
      ['earnings', 'Earnings & Reports'],
      ['customurl', 'Custom URL'],
      ['verification', 'Verification Status'],
      ['settings', 'Account Settings'],
    ];

    const switcherHtml = state.properties.length > 1 ? `
      <select class="form-control" id="propSwitcher" style="margin-bottom:10px;font-size:12px;padding:7px 10px;">
        ${state.properties.map(pr => `<option value="${esc(pr.id)}" ${pr.id === p.id ? 'selected' : ''}>${esc(pr.name || pr.id)}</option>`).join('')}
      </select>
    ` : '';

    let bodyHtml = '';
    if (state.manageTab === 'dashboard') {
      const earn = await api(`/api/owner/properties/${p.id}/earnings`);
      const s = earn.summary || {};
      bodyHtml = `
        <h2 style="font-size:24px;margin-bottom:4px;">${esc(p.name || p.id)}</h2>
        <p style="color:var(--p-muted);margin-bottom:14px;">Property ID: <strong>${esc(p.id)}</strong> · Status: <span class="badge badge-${p.status.toLowerCase()}">${esc(p.status.replace(/_/g, ' '))}</span> · Availability: ${p.is_available === 0 ? `<strong style="color:#ff4d4f;">NOT AVAILABLE</strong>` : `<strong style="color:#3ddc84;">AVAILABLE</strong>`} ${p.public_url && p.status === 'APPROVED' ? `· <a href="${esc(p.public_url)}" target="_blank" style="color:var(--p-blue);font-weight:600;">Open Public Page ↗</a>` : ''}</p>
        <div class="card" style="margin-bottom:18px;">
          <h3 style="margin-bottom:8px;">Property Availability</h3>
          <p style="font-size:13px;color:var(--p-muted);margin-bottom:12px;">Setting your property to <strong>Not Available</strong> hides new bookings while keeping your listing visible and protecting existing bookings.</p>
          <form id="propAvailStatusForm" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
            <label class="check-tile" style="padding:8px 14px;"><input type="radio" name="propAvailState" value="AVAILABLE" ${p.is_available !== 0 ? 'checked' : ''} /> <strong style="color:#3ddc84;">Available</strong></label>
            <label class="check-tile" style="padding:8px 14px;"><input type="radio" name="propAvailState" value="NOT_AVAILABLE" ${p.is_available === 0 ? 'checked' : ''} /> <strong style="color:#ff4d4f;">Not Available</strong></label>
            <button class="btn btn-primary" type="submit" id="savePropAvailBtn">Save Changes</button>
          </form>
        </div>
        <div class="kpi-grid">
          <div class="kpi-card"><small>Total Bookings</small><strong>${s.totalBookings || 0}</strong></div>
          <div class="kpi-card"><small>Gross Revenue</small><strong>${fmtMoney(s.grossRevenue || 0)}</strong></div>
          <div class="kpi-card"><small>KAYSTA Commission</small><strong>${fmtMoney(s.totalCommission || 0)}</strong></div>
          <div class="kpi-card"><small>Net Owner Earnings</small><strong>${fmtMoney(s.netEarnings || 0)}</strong></div>
        </div>
        <div class="card">
          <h3>Quick Actions</h3>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">
            <button class="btn btn-primary" data-mtab="customurl">View / Edit Custom URL</button>
            <button class="btn btn-outline" data-mtab="bookings">Manage Bookings</button>
            <button class="btn btn-outline" data-mtab="availability">Rates &amp; Availability</button>
            <button class="btn btn-outline" id="reopenWizBtn">Edit in Full Wizard</button>
          </div>
        </div>
      `;
    } else if (state.manageTab === 'info') {
      bodyHtml = `
        <div class="card">
          <h2 class="card-title">Property Information</h2>
          <p><strong>Name:</strong> ${esc(p.name)}</p>
          <p style="margin-top:6px;"><strong>Type:</strong> ${esc(p.property_type)}</p>
          <p style="margin-top:6px;"><strong>Address:</strong> ${esc(p.address?.full_address)}, ${esc(p.address?.city)}, ${esc(p.address?.state)} – ${esc(p.address?.pincode)}</p>
          <p style="margin-top:6px;"><strong>Public Customer Care:</strong> ${esc(p.verification?.customer_care_phone || 'Not set')}</p>
          <p style="margin-top:6px;"><strong>Description:</strong> ${esc(p.description || '—')}</p>
          <button class="btn btn-primary" style="margin-top:16px;" id="editInfoWizBtn">Edit Property Information</button>
        </div>
      `;
    } else if (state.manageTab === 'rooms') {
      bodyHtml = `
        <div class="card">
          <h2 class="card-title">Manage Rooms &amp; Beds</h2>
          <div class="data-table-wrap" style="margin-top:12px;">
            <table class="data-table">
              <thead><tr><th>Space / Category</th><th>Type</th><th>Qty</th><th>Max Guests</th><th>Beds</th></tr></thead>
              <tbody>${(p.rooms || []).map(r => `<tr><td><strong>${esc(r.space_name)}</strong></td><td>${esc(r.space_type)}</td><td>${r.quantity}</td><td>${r.max_guests}</td><td>${Object.entries(r.beds || {}).map(([k,v]) => `${v} ${k}`).join(', ') || '0'}</td></tr>`).join('')}</tbody>
            </table>
          </div>
          <button class="btn btn-primary" style="margin-top:14px;" id="editRoomsBtn">Edit Beds &amp; Categories</button>
        </div>
      `;
    } else if (state.manageTab === 'photos') {
      bodyHtml = `
        <div class="card">
          <h2 class="card-title">Photos &amp; Gallery (${(p.photos || []).length})</h2>
          <div class="photo-grid">${(p.photos || []).map(ph => `<div class="photo-item ${ph.is_cover ? 'cover' : ''}">${ph.is_cover ? `<span class="photo-badge">Cover</span>` : ''}<img src="${esc(ph.file_path)}" /></div>`).join('')}</div>
          <button class="btn btn-primary" style="margin-top:14px;" id="editPhotosBtn">Upload / Manage Photos</button>
        </div>
      `;
    } else if (state.manageTab === 'facilities') {
      bodyHtml = `
        <div class="card">
          <h2 class="card-title">Facilities, Services &amp; House Rules</h2>
          <p><strong>Facilities:</strong> ${(p.facilities || []).map(f => esc(f.facility_key)).join(', ') || 'None'}</p>
          <p style="margin-top:8px;"><strong>Breakfast:</strong> ${p.services?.breakfast_served ? 'Yes' : 'No'} · <strong>Parking:</strong> ${esc(p.services?.parking_type)} ${p.services?.parking_charge ? `(₹${p.services.parking_charge}/day)` : ''}</p>
          <p style="margin-top:8px;"><strong>Rules:</strong> Smoking ${p.houseRules?.smoking_allowed ? 'Yes' : 'No'} · Parties ${p.houseRules?.parties_allowed ? 'Yes' : 'No'} · Pets: ${esc(p.houseRules?.pets_allowed)} · Check-in ${esc(p.houseRules?.check_in_time)} / Check-out ${esc(p.houseRules?.check_out_time)}</p>
          <button class="btn btn-primary" style="margin-top:14px;" id="editFacBtn">Edit Facilities &amp; Rules</button>
        </div>
      `;
    } else if (state.manageTab === 'bookings') {
      const bf = state.bkFilter || 'all';
      const ALL_STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];
      const resp = await api(`/api/owner/properties/${p.id}/bookings?filter=${encodeURIComponent(bf)}`);
      const bks = resp.bookings || [];
      const counts = resp.counts || {};
      state._ownerBookings = bks;
      const filterTabs = [
        ['all', `All (${counts.all || 0})`],
        ['new', `New (${counts.new || 0})`],
        ['upcoming', `Upcoming (${counts.upcoming || 0})`],
        ['today_checkin', `Today's Check-ins (${counts.today_checkin || 0})`],
        ['today_checkout', `Today's Check-outs (${counts.today_checkout || 0})`],
        ['completed', `Completed (${counts.completed || 0})`],
        ['cancelled', `Cancelled (${counts.cancelled || 0})`],
      ];
      bodyHtml = `
        <h2 style="font-size:22px;margin-bottom:10px;">Bookings &amp; Authorized Guest Details</h2>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px;">
          ${filterTabs.map(([k, lbl]) => `<button type="button" class="btn ${bf === k ? 'btn-primary' : 'btn-outline'} btn-sm" data-obk-filter="${k}">${lbl}</button>`).join('')}
        </div>
        <div class="data-table-wrap">
          <table class="data-table" style="min-width:820px;">
            <thead><tr><th>Booking ID &amp; IST</th><th>Guest &amp; Origin</th><th>Stay &amp; Room</th><th>Amount &amp; Payment</th><th>Message</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${bks.length ? bks.map(b => `
                <tr>
                  <td><strong>${esc(b.id)}</strong><br/><small>${esc(b.created_at_ist || b.created_at)}</small></td>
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
                    <small style="color:var(--p-green);">Earn ${fmtMoney(b.owner_earnings)}</small><br/>
                    <span class="badge badge-${b.payment_status.toLowerCase()}" style="font-size:10px;">${esc(b.payment_status.replace(/_/g, ' '))}</span>
                  </td>
                  <td><small style="color:var(--p-muted);">${esc(b.special_requests || '—')}</small></td>
                  <td>
                    <select class="form-control" style="font-size:12px;padding:4px 6px;" data-bk-status="${esc(b.id)}">
                      ${ALL_STATUSES.map(s => `<option value="${s}" ${b.status === s ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}
                    </select>
                  </td>
                  <td>
                    <div style="display:flex;gap:4px;flex-wrap:wrap;">
                      <a class="btn btn-outline btn-sm" href="tel:${esc(String(b.guest_phone || '').replace(/\s+/g, ''))}">Call</a>
                      ${b.guest_email ? `<a class="btn btn-outline btn-sm" href="mailto:${esc(b.guest_email)}">Email</a>` : ''}
                      <button type="button" class="btn btn-outline btn-sm" data-obk-dl="${esc(b.id)}">Download</button>
                    </div>
                  </td>
                </tr>
              `).join('') : `<tr><td colspan="7" style="text-align:center;color:var(--p-muted);padding:24px;">No bookings found in this view.</td></tr>`}
            </tbody>
          </table>
        </div>
      `;
    } else if (state.manageTab === 'cancelled') {
      const resp = await api(`/api/owner/properties/${p.id}/cancelled-bookings`);
      const bks = resp.bookings || [];
      bodyHtml = `
        <h2 style="font-size:22px;margin-bottom:10px;">Cancelled Bookings (${bks.length})</h2>
        <div class="data-table-wrap">
          <table class="data-table" style="min-width:900px;">
            <thead><tr><th>Booking ID &amp; Times (IST)</th><th>Customer</th><th>Stay &amp; Room</th><th>Amount / Refund</th><th>Reason</th><th>Status</th></tr></thead>
            <tbody>
              ${bks.length ? bks.map(b => `
                <tr>
                  <td><strong>${esc(b.id)}</strong><br/><small>Booked: ${esc(b.created_at_ist)}<br/>Cancelled: ${esc(b.cancelled_at_ist)}</small></td>
                  <td><strong>${esc(b.guest_first_name)} ${esc(b.guest_last_name)}</strong><br/><small>${esc(b.guest_phone)}${b.guest_email ? `<br/>${esc(b.guest_email)}` : ''}</small></td>
                  <td>${esc(b.check_in)} → ${esc(b.check_out)}<br/><small>${b.nights}N · ${b.adults}A ${b.children}C · ${b.rooms_count}R<br/>${esc(b.room_name || '')}</small></td>
                  <td><strong>${fmtMoney(b.total_amount)}</strong><br/><small>Charge: ${fmtMoney(b.cancellation_charge || 0)}<br/>Refund: ${fmtMoney(b.refund_amount || 0)} (${esc(b.refund_status || 'NONE')})</small></td>
                  <td><small>${esc(b.cancellation_reason || 'Not provided')}</small></td>
                  <td><span class="badge badge-cancelled">Cancelled</span><br/><small>By: ${esc(b.cancelled_by || 'CUSTOMER')}</small></td>
                </tr>
              `).join('') : `<tr><td colspan="6" style="text-align:center;color:var(--p-muted);padding:24px;">No cancelled bookings for this property.</td></tr>`}
            </tbody>
          </table>
        </div>
      `;
    } else if (state.manageTab === 'notifications') {
      state.activeSection = 'notifications';
      state.notifFilter = 'all';
      return renderNotificationsPage();
    } else if (state.manageTab === 'availability') {
      bodyHtml = `
        <div class="card">
          <h2 class="card-title">Rates &amp; Availability</h2>
          <div style="margin-bottom:18px;padding:14px;border:1px solid rgba(255,196,0,0.3);border-radius:8px;background:#161616;">
            <div style="font-weight:700;margin-bottom:8px;">Property Availability Status: ${p.is_available === 0 ? `<span style="color:#ff4d4f;font-weight:800;">NOT AVAILABLE</span>` : `<span style="color:#3ddc84;font-weight:800;">AVAILABLE</span>`}</div>
            <form id="propAvailStatusForm" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
              <label class="check-tile" style="padding:8px 14px;"><input type="radio" name="propAvailState" value="AVAILABLE" ${p.is_available !== 0 ? 'checked' : ''} /> <strong style="color:#3ddc84;">Available</strong></label>
              <label class="check-tile" style="padding:8px 14px;"><input type="radio" name="propAvailState" value="NOT_AVAILABLE" ${p.is_available === 0 ? 'checked' : ''} /> <strong style="color:#ff4d4f;">Not Available</strong></label>
              <button class="btn btn-primary" type="submit" id="savePropAvailBtn">Save Changes</button>
            </form>
            <div class="form-hint" style="margin-top:6px;">Existing confirmed bookings are never cancelled or deleted when set to Not Available.</div>
          </div>
          <p class="card-subtitle">Current base rate: <strong>${fmtMoney(p.pricing?.base_price)}</strong> / night · Promo 20%: ${p.pricing?.promo_enabled ? 'Enabled' : 'Disabled'} (${p.pricing?.promo_used_bookings || 0}/3 used)</p>
          <form id="quickPriceForm" style="max-width:420px;margin-bottom:20px;">
            <div class="form-group"><label>Update price per night (INR)</label><input class="form-control" type="number" id="qpBase" min="50" value="${p.pricing?.base_price || 0}" required /></div>
            <label class="check-tile" style="margin-bottom:12px;"><input type="checkbox" id="qpPromo" ${p.pricing?.promo_enabled ? 'checked' : ''} /> Enable 20% New Property Promotion</label>
            <button class="btn btn-primary" type="submit">Save Rate</button>
          </form>
          <hr style="border:none;border-top:1px solid var(--p-border);margin:18px 0;" />
          <h3 style="font-size:16px;margin-bottom:10px;">Block / Override Date Inventory</h3>
          <form id="availForm" class="form-row-3">
            <select class="form-control" id="avRoom">${(p.rooms || []).map(r => `<option value="${esc(r.id)}">${esc(r.space_name)}</option>`).join('')}</select>
            <input class="form-control" type="date" id="avDate" required />
            <input class="form-control" type="number" min="0" id="avQty" value="1" placeholder="Rooms avail" required />
            <button class="btn btn-outline" type="submit">Update Date</button>
          </form>
        </div>
      `;
    } else if (state.manageTab === 'earnings') {
      const earn = await api(`/api/owner/properties/${p.id}/earnings`);
      const s = earn.summary || {};
      bodyHtml = `
        <div class="card">
          <h2 class="card-title">Earnings &amp; Commission Report</h2>
          <div class="calc-box">
            <div class="calc-line"><span>Active / completed bookings</span><strong>${s.activeBookings || 0}</strong></div>
            <div class="calc-line"><span>Gross revenue</span><strong>${fmtMoney(s.grossRevenue || 0)}</strong></div>
            <div class="calc-line"><span>KAYSTA commission (${p.commission_rate}%)</span><span style="color:var(--p-red);">− ${fmtMoney(s.totalCommission || 0)}</span></div>
            <div class="calc-line total"><span>Net owner earnings</span><span style="color:var(--p-green);">${fmtMoney(s.netEarnings || 0)}</span></div>
          </div>
        </div>
      `;
    } else if (state.manageTab === 'customurl') {
      const fullUrl = `${window.location.origin}${p.public_url || ''}`;
      bodyHtml = `
        <div class="card">
          <h2 class="card-title">Custom Property URL</h2>
          <p class="card-subtitle">Share your SEO-friendly public link. Changing the slug automatically creates a permanent 301 redirect from the old URL.</p>
          <div class="url-preview-box">${esc(fullUrl)}</div>
          <div style="display:flex;gap:10px;margin:12px 0 20px;flex-wrap:wrap;">
            <button class="btn btn-outline btn-sm" id="copyUrlBtn">Copy URL</button>
            ${p.status === 'APPROVED' ? `<a class="btn btn-success btn-sm" href="${esc(p.public_url)}" target="_blank">Open Public Property Page ↗</a>` : `<span class="badge badge-pending">Goes live after Super Admin approval</span>`}
          </div>
          <form id="editSlugForm" style="max-width:440px;">
            <div class="form-group"><label>Edit Custom Slug</label><input class="form-control" id="newSlugInp" value="${esc(p.slug || '')}" required /></div>
            <button class="btn btn-primary" type="submit">Save Custom URL</button>
          </form>
        </div>
      `;
    } else if (state.manageTab === 'verification') {
      bodyHtml = `
        <div class="card">
          <h2 class="card-title">Verification Status</h2>
          <p>Property Status: <span class="badge badge-${p.status.toLowerCase()}">${esc(p.status.replace(/_/g, ' '))}</span></p>
          <p style="margin-top:8px;">Owner Verification: <span class="badge badge-${(p.verification?.verified_status || 'pending').toLowerCase()}">${esc(p.verification?.verified_status || 'PENDING')}</span></p>
          <div class="alert alert-info" style="margin-top:14px;">Your personal phone number, date of birth, and residential village are stored securely and hidden from the public website.</div>
          <button class="btn btn-outline" id="editVerBtn">Update Verification Details</button>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="card">
          <h2 class="card-title">Account Settings</h2>
          <p><strong>Owner:</strong> ${esc(state.user.firstName)} ${esc(state.user.lastName)}</p>
          <p style="margin-top:6px;"><strong>Owner ID:</strong> ${esc(state.user.ownerId)}</p>
          <p style="margin-top:6px;"><strong>Email:</strong> ${esc(state.user.email)}</p>
          <p style="margin-top:6px;"><strong>Phone:</strong> ${esc(state.user.phone)}</p>
          <button class="btn btn-danger-outline" style="margin-top:16px;" id="accLogoutBtn">Sign out of all devices</button>
        </div>
      `;
    }

    const unreadSide = (state.notifications || []).filter(n => !n.is_read).length;
    root.innerHTML = `
      <div class="dash-shell">
        <aside class="dash-sidebar">
          <button class="nav-item" id="backAllPropsBtn">← All Properties</button>
          ${switcherHtml}
          <h4>Manage Property</h4>
          ${tabs.map(([k, lbl]) => `<button class="nav-item ${state.manageTab === k ? 'active' : ''}" data-mtab="${k}">${lbl}${k === 'notifications' && unreadSide ? ` <span class="badge badge-pending" style="margin-left:auto;">${unreadSide}</span>` : ''}</button>`).join('')}
          <button class="nav-item" id="sideLogoutBtn" style="color:var(--p-red);margin-top:10px;">Logout</button>
        </aside>
        <section class="dash-main">${bodyHtml}</section>
      </div>
    `;

    document.getElementById('backAllPropsBtn').onclick = () => { state.activeSection = 'overview'; renderOwnerOverview(); };
    document.getElementById('sideLogoutBtn').onclick = doLogout;
    const sw = document.getElementById('propSwitcher');
    if (sw) sw.onchange = async () => { state.activePropertyId = sw.value; await refreshDashboard(); renderPropertyAdminPanel(); };
    root.querySelectorAll('[data-mtab]').forEach(btn => {
      btn.onclick = () => { state.manageTab = btn.getAttribute('data-mtab'); renderPropertyAdminPanel(); };
    });

    const wireWiz = (id, step) => { const el = document.getElementById(id); if (el) el.onclick = () => { state.activeSection = 'wizard'; state.wizardStep = step; renderWizard(); }; };
    wireWiz('reopenWizBtn', 2); wireWiz('editInfoWizBtn', 7); wireWiz('editRoomsBtn', 3); wireWiz('editPhotosBtn', 8); wireWiz('editFacBtn', 4); wireWiz('editVerBtn', 10);

    root.querySelectorAll('[data-obk-filter]').forEach(btn => {
      btn.onclick = () => { state.bkFilter = btn.getAttribute('data-obk-filter'); renderPropertyAdminPanel(); };
    });
    root.querySelectorAll('[data-obk-dl]').forEach(btn => {
      btn.onclick = () => {
        const b = (state._ownerBookings || []).find(x => x.id === btn.getAttribute('data-obk-dl'));
        if (!b) return;
        const txt = [
          `KAYSTA.com — HOTEL BOOKING DETAILS (${b.id})`,
          `Hotel: ${p.name} (${p.id})`,
          `Booked On (IST): ${b.created_at_ist || b.created_at}`,
          `Guest: ${b.guest_first_name} ${b.guest_last_name}`,
          `Phone: ${b.guest_phone}`,
          b.guest_email ? `Email: ${b.guest_email}` : null,
          `City/Country: ${b.guest_city || ''}, ${b.guest_country || ''}`,
          `Check-in: ${b.check_in} | Check-out: ${b.check_out} (${b.total_days || (b.nights + 1)}D / ${b.nights}N)`,
          `Occupancy: ${b.adults} Adult(s), ${b.children} Child(ren), ${b.rooms_count} Room(s) — ${b.room_name || ''}`,
          `Total: ₹${b.total_amount} | Owner Earnings: ₹${b.owner_earnings}`,
          `Payment: ${b.payment_status} | Status: ${b.status}`,
          b.special_requests ? `Message: ${b.special_requests}` : null,
        ].filter(Boolean).join('\n');
        const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = `Booking-${b.id}.txt`;
        document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      };
    });
    root.querySelectorAll('[data-bk-status]').forEach(sel => {
      sel.onchange = async () => {
        try {
          await api(`/api/owner/properties/${p.id}/bookings/${sel.getAttribute('data-bk-status')}/status`, { method: 'PUT', body: { status: sel.value } });
          toast('Booking status synchronized!');
        } catch (err) { toast(err.message); renderPropertyAdminPanel(); }
      };
    });
    const pasf = document.getElementById('propAvailStatusForm');
    if (pasf) pasf.onsubmit = async (e) => {
      e.preventDefault();
      const val = pasf.querySelector('input[name="propAvailState"]:checked')?.value || 'AVAILABLE';
      const btn = document.getElementById('savePropAvailBtn');
      if (btn) btn.disabled = true;
      try {
        const resp = await api(`/api/owner/properties/${p.id}/availability-status`, {
          method: 'PUT',
          body: { availabilityStatus: val },
        });
        state.activeProperty = resp.property;
        await refreshDashboard();
        toast(`Property availability saved: ${val === 'AVAILABLE' ? 'AVAILABLE' : 'NOT AVAILABLE'}`);
        renderPropertyAdminPanel();
      } catch (err) {
        toast(err.message);
        if (btn) btn.disabled = false;
      }
    };
    const qpf = document.getElementById('quickPriceForm');
    if (qpf) qpf.onsubmit = async (e) => {
      e.preventDefault();
      const resp = await api(`/api/owner/properties/${p.id}/pricing`, { method: 'PUT', body: { basePrice: Number(document.getElementById('qpBase').value), promoEnabled: document.getElementById('qpPromo').checked } });
      state.activeProperty = resp.property; toast('Price updated!'); renderPropertyAdminPanel();
    };
    const af = document.getElementById('availForm');
    if (af) af.onsubmit = async (e) => {
      e.preventDefault();
      await api(`/api/owner/properties/${p.id}/availability`, { method: 'PUT', body: { roomId: document.getElementById('avRoom').value, date: document.getElementById('avDate').value, availableRooms: Number(document.getElementById('avQty').value), isBlocked: Number(document.getElementById('avQty').value) === 0 } });
      toast('Availability saved!');
    };
    const copyBtn = document.getElementById('copyUrlBtn');
    if (copyBtn) copyBtn.onclick = () => { navigator.clipboard?.writeText(`${window.location.origin}${p.public_url || ''}`); toast('URL copied to clipboard!'); };
    const esf = document.getElementById('editSlugForm');
    if (esf) esf.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const resp = await api(`/api/owner/properties/${p.id}/details`, { method: 'PUT', body: { name: p.name, description: p.description, customSlug: document.getElementById('newSlugInp').value, city: p.address?.city } });
        state.activeProperty = resp.property;
        toast('Custom URL updated! Old URL permanently redirected (301).');
        renderPropertyAdminPanel();
      } catch (err) { toast(err.message); }
    };
    const accOut = document.getElementById('accLogoutBtn');
    if (accOut) accOut.onclick = doLogout;
  }

  /* ------------------------------------------------------------------------
     CLIENT-SIDE ROUTER
     ------------------------------------------------------------------------ */
  async function route() {
    destroyFireworks();
    const path = window.location.pathname;
    if (!state.user) {
      try {
        const me = await api('/api/auth/me');
        if (me.authenticated) state.user = me.user;
      } catch {}
    }
    renderHeader();

    if (path === '/list-your-property') return renderLanding();
    if (path === '/hotel-admin/register') return renderRegister();
    if (path === '/hotel-admin/login' || path === '/hotel-admin' || path === '/hotel-admin/') {
      if (state.user && (state.user.role === 'HOTEL_OWNER' || state.user.role === 'SUPER_ADMIN')) {
        return navigate('/hotel-admin/dashboard');
      }
      return renderLogin();
    }
    if (path === '/hotel-admin/forgot-password') return renderForgotPassword();
    if (path === '/hotel-admin/dashboard' || path === '/hotel-admin/properties') {
      if (!state.user) return navigate('/hotel-admin/login');
      return renderDashboard();
    }
    return renderLanding();
  }

  window.addEventListener('popstate', route);
  route();
})();

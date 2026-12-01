/* ═══════════════════════════════════════════════════════════════════════
   NEXUS ENGENEERING — Логика портала v1.1
   Проверка авторизации + умные редиректы
   ═══════════════════════════════════════════════════════════════════════ */

const Portal = (() => {

  /* Версія проєкту (портал). Для HR-ядра — APP_VERSION в app.js */
  const PORTAL_VERSION = '6.1.8';

  const USERS_KEY = 'nexus_users_v1';
  const SESSION_KEY = 'nexus_session_v1';
  const INV_KEY = 'nexus_inventory_v1';
  const SESSION_TTL = 12 * 60 * 60 * 1000;

  function inventoryStorageKey() {
    const tenantId = window.NexusCore?.getActiveTenantId?.() || localStorage.getItem('nexus_active_tenant_id');
    return tenantId ? INV_KEY + '::tenant:' + tenantId : null;
  }

  function loadInventory() {
    const key = inventoryStorageKey();
    if (!key) return { items: [] };
    try { return JSON.parse(localStorage.getItem(key) || '{"items":[]}') || { items: [] }; }
    catch (_) { return { items: [] }; }
  }

  function loadUsers() {
    try {
      const r = localStorage.getItem(USERS_KEY);
      if (r) { const p = JSON.parse(r); if (Array.isArray(p)) return p; }
    } catch (e) {}
    return [];
  }
  function saveUsers(users) {
    try { localStorage.setItem(USERS_KEY, JSON.stringify(users)); } catch (e) {}
  }
  function setSession(userId) {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ userId, expiresAt: Date.now() + SESSION_TTL }));
    } catch (e) {}
  }

  function authDisplayName(profile, username) {
    const name = String(profile?.display_name || '').trim();
    return name && !/@login\.nexus\.invalid$/i.test(name) ? name : username;
  }

  /* --- Кто вошёл (из сессии) --- */
  function getCurrentUser() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const sess = JSON.parse(raw);
      if (!sess || !sess.userId) return null;
      if (sess.expiresAt && sess.expiresAt < Date.now()) {
        localStorage.removeItem(SESSION_KEY);
        return null;
      }
      const users = JSON.parse(localStorage.getItem(USERS_KEY) || '[]');
      return users.find(u => u.id === sess.userId) || null;
    } catch(e) { return null; }
  }

  function showAuth(msg) {
    const ov = document.getElementById('portal-auth-ov');
    if (ov) ov.classList.remove('hidden');
    document.body.classList.add('portal-locked');
    const err = document.getElementById('portal-auth-err');
    if (err) err.textContent = msg || '';
  }
  function hideAuth() {
    const ov = document.getElementById('portal-auth-ov');
    if (ov) ov.classList.add('hidden');
    document.body.classList.remove('portal-locked');
    const err = document.getElementById('portal-auth-err');
    if (err) err.textContent = '';
  }
  function setAuthMode(mode) {
    const title = document.getElementById('portal-auth-t');
    const hint = document.getElementById('portal-auth-h');
    const conf = document.getElementById('portal-conf-f');
    const btn = document.getElementById('portal-auth-btn');
    if (title) title.textContent = 'Вхід до системи NEXUS';
    if (hint) hint.textContent = 'Увійдіть за логіном і паролем, виданими адміністратором';
    if (conf) conf.style.display = 'none';
    if (btn) btn.textContent = 'Увійти';
  }

  async function submitAuth() {
    const username = (document.getElementById('portal-au')?.value || '').trim();
    const password = document.getElementById('portal-ap')?.value || '';
    const err = document.getElementById('portal-auth-err');
    const setErr = m => { if (err) err.textContent = m; };
    const btn = document.getElementById('portal-auth-btn');

    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,30}[a-zA-Z0-9]$/.test(username) || username.includes('..')) {
      setErr('Логін має містити 3–32 латинські літери, цифри або символи _ . -');
      return;
    }
    if (!password) { setErr('Введіть пароль'); return; }
    if (!window.nexusAuth) { setErr('Supabase Auth не підключено'); return; }

    if (btn) { btn.disabled = true; btn.textContent = 'Зачекайте...'; }

    try {
      let current = await nexusAuth.signIn(username, password);
      if (!current.session) {
        setErr("Невірне ім'я користувача або пароль");
        return;
      }

      if (!current.context?.membership) {
        await nexusAuth.createTenant('NEXUS ERP', 'Основна компанія', null);
        current = await nexusAuth.getSession();
      }

      if (!current.context?.membership) {
        throw new Error('Для облікового запису не налаштовано доступ до компанії');
      }
      const authUser = current.user;
      const preferences = current.profile?.preferences || {};
      const authCache = {
        id: authUser.id,
        username: authUser.app_metadata?.username || nexusAuth.normalizeUsername(username),
        fullName: authDisplayName(current.profile, username),
        role: preferences.nexus_role || (current.context.permissions.includes('tenant.manage') ? 'admin' : 'manager'),
        modules: preferences.nexus_modules || [],
        employeeId: preferences.employee_id || null,
        createdAt: authUser.created_at
      };
      saveUsers([authCache]);
      setSession(authUser.id);
      hideAuth();
      afterLogin();
    } catch (e) {
      console.error(e);
      const message = String(e?.message || e || '').trim();
      if (/invalid login credentials|invalid credentials/i.test(message)) {
        setErr("Невірне ім'я користувача або пароль");
      } else if (/fetch|network|failed to fetch/i.test(message)) {
        setErr('Не вдалося підключитися до Supabase. Перевірте інтернет-з’єднання.');
      } else {
        setErr(message || 'Невідома помилка авторизації');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Увійти'; }
    }
  }

  function afterLogin() {
    renderVersion();
    renderGreeting();
    renderUser();
    applyModuleAccess();
    renderQuickStats();
    renderCabinet().catch(e => console.error(e));
    try {
      const redirect = sessionStorage.getItem('nexus_redirect_after_login');
      if (redirect && redirect !== 'index.html' && redirect !== './' && redirect !== '/') {
        sessionStorage.removeItem('nexus_redirect_after_login');
        setTimeout(() => { location.href = redirect; }, 200);
      }
    } catch (e) {}
  }
  async function initAuthGate() {
    if (window.nexusAuth) {
      try {
        let current = await nexusAuth.getSession();
        if (current.session) {
          if (!current.context?.membership) {
            await nexusAuth.createTenant('NEXUS ERP', 'Основна компанія', null);
            current = await nexusAuth.getSession();
          }
          if (!current.context?.membership) throw new Error('Для облікового запису не налаштовано доступ до компанії');
          const authUser = current.user;
          const preferences = current.profile?.preferences || {};
          const authCache = {
            id: authUser.id,
            username: authUser.app_metadata?.username || '',
            fullName: authDisplayName(current.profile, authUser.app_metadata?.username || 'Користувач'),
            role: preferences.nexus_role || (current.context.permissions.includes('tenant.manage') ? 'admin' : 'manager'),
            modules: preferences.nexus_modules || [],
            employeeId: preferences.employee_id || null,
            createdAt: authUser.created_at
          };
          saveUsers([authCache]);
          setSession(authUser.id);
          hideAuth();
          return true;
        }
      } catch (e) {
        console.error('[NEXUS] Не вдалося перевірити Supabase-сесію:', e);
      }
    }
    setAuthMode('login');
    showAuth();
    return false;
  }

  /* --- Кнопка юзера в шапке --- */
  function closeUserMenu() {
    const menu = document.getElementById('portal-user-menu');
    if (menu) menu.hidden = true;
  }
  function toggleUserMenu() {
    const menu = document.getElementById('portal-user-menu');
    if (!menu) return;
    menu.hidden = !menu.hidden;
  }
  function logout() {
    try {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    } catch (e) {}
    if (window.nexusAuth) nexusAuth.signOut();
    closeUserMenu();
    setAuthMode('login');
    showAuth();
    renderUser();
  }
  function setAvatarEl(el, user, initials) {
    if (!el) return;
    if (user && user.photo) {
      el.textContent = '';
      el.style.backgroundImage = 'url(' + user.photo + ')';
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      el.style.color = 'transparent';
    } else {
      el.style.backgroundImage = '';
      el.textContent = initials || '?';
      el.style.background = 'linear-gradient(135deg,#fbbf24,#f59e0b)';
      el.style.color = '#78350f';
    }
  }

  function renderUser() {
    const btn = document.getElementById('portal-user-btn');
    const nameEl = document.getElementById('portal-user-name');
    const roleEl = document.getElementById('portal-user-role');
    const avEl = document.getElementById('portal-user-avatar');
    const menu = document.getElementById('portal-user-menu');
    if (!btn || !nameEl) return;

    const user = getCurrentUser();
    if (!user) {
      nameEl.textContent = 'Увійти';
      roleEl.textContent = 'потрібна авторизація';
      avEl.textContent = '→';
      avEl.style.backgroundImage = '';
      avEl.style.background = 'linear-gradient(135deg,#ef4444,#dc2626)';
      avEl.style.color = '#fff';
      if (menu) menu.hidden = true;
      btn.onclick = () => { closeUserMenu(); setAuthMode('login'); showAuth(); };
      renderSidebarUser(null);
      return;
    }
    const roleMap = { admin: 'Адміністратор', manager: 'Менеджер', viewer: 'Перегляд' };
    const displayName = user.fullName || user.username;
    const roleLabel = roleMap[user.role] || user.role;
    nameEl.textContent = displayName;
    roleEl.textContent = roleLabel;
    const usersBtn = document.getElementById('portal-menu-users');
    if (usersBtn) usersBtn.style.display = user.role === 'admin' ? '' : 'none';
    const initials = displayName.split(/\s+/).map(w => w[0]).join('').slice(0,2).toUpperCase();
    setAvatarEl(avEl, user, initials);

    const mn = document.getElementById('portal-menu-name');
    const mr = document.getElementById('portal-menu-role');
    if (mn) mn.textContent = displayName;
    if (mr) mr.textContent = roleLabel;

    btn.onclick = (e) => {
      e.stopPropagation();
      toggleUserMenu();
    };
    const outBtn = document.getElementById('portal-menu-logout');
    if (outBtn) outBtn.onclick = (e) => { e.stopPropagation(); logout(); };

    if (!window.__portalUserMenuBound) {
      window.__portalUserMenuBound = true;
      document.addEventListener('click', (ev) => {
        const wrap = document.querySelector('.portal-user-wrap');
        if (wrap && !wrap.contains(ev.target)) closeUserMenu();
      });
      const photoBtn = document.getElementById('portal-menu-photo');
      const photoFile = document.getElementById('portal-photo-file');
      if (photoBtn && photoFile) {
        photoBtn.onclick = (e) => { e.stopPropagation(); photoFile.click(); };
        photoFile.onchange = () => {
          const f = photoFile.files && photoFile.files[0];
          if (!f) return;
          if (f.size > 800 * 1024) { alert('Фото занадто велике (макс. 800 КБ)'); return; }
          const reader = new FileReader();
          reader.onload = () => {
            const me = getCurrentUser();
            if (!me) return;
            const users = loadUsers();
            const i = users.findIndex(u => u.id === me.id);
            if (i < 0) return;
            users[i].photo = reader.result;
            saveUsers(users);
            renderUser();
            renderCabinet().catch(e => console.error(e));
            if (window.NexusCore && NexusCore.audit) NexusCore.audit('user.photo', 'user', { id: me.id });
          };
          reader.readAsDataURL(f);
          photoFile.value = '';
        };
      }
    }
    renderSidebarUser(user);
  }

  function renderSidebarUser(user) {
    const nameEl = document.getElementById('sidebar-user-name');
    const roleEl = document.getElementById('sidebar-user-role');
    const avEl = document.getElementById('sidebar-avatar');
    if (!nameEl) return;
    const roleMap = { admin: 'Адміністратор', manager: 'Менеджер', viewer: 'Перегляд' };
    if (!user) {
      nameEl.textContent = 'Гість';
      if (roleEl) roleEl.textContent = 'не авторизовано';
      if (avEl) { avEl.textContent = '?'; avEl.style.backgroundImage = ''; }
      return;
    }
    const displayName = user.fullName || user.username;
    nameEl.textContent = displayName;
    if (roleEl) roleEl.textContent = roleMap[user.role] || user.role;
    const initials = displayName.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
    setAvatarEl(avEl, user, initials);
  }

  /* --- Часы --- */
  function tickClock() {
    const el = document.getElementById('portal-clock');
    if (!el) return;
    const d = new Date();
    const wd = ['Нд','Пн','Вт','Ср','Чт','Пт','Сб'][d.getDay()];
    const pad = n => String(n).padStart(2, '0');
    el.textContent = `${wd}, ${pad(d.getDate())}.${pad(d.getMonth()+1)}.${d.getFullYear()} · ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /* --- Приветствие --- */
  function renderGreeting() {
    const el = document.getElementById('portal-greet');
    if (!el) return;
    const h = new Date().getHours();
    let word = 'Доброго дня';
    if (h < 6) word = 'Доброї ночі';
    else if (h < 12) word = 'Доброго ранку';
    else if (h < 18) word = 'Доброго дня';
    else word = 'Доброго вечора';
    const user = getCurrentUser();
    const suffix = user ? ', ' + (user.fullName || user.username).split(' ')[0] : '';
    el.textContent = word + suffix;
  }

  /* --- Мини-статистика --- */
  function renderQuickStats() {
    let employees = 0, onVac = 0, onSick = 0, invTotal = 0, invCost = 0;
    try {
      const db = window.NexusCore?.readHR?.({}) || {};
      const emps = db.employees || [];
      employees = emps.length;
      const today = new Date().toISOString().slice(0, 10);
      emps.forEach(e => {
        (e.leaves || []).forEach(l => { if (l.start <= today && l.end >= today) onVac++; });
        (e.sickLeaves || []).forEach(s => { if (s.start <= today && s.end >= today) onSick++; });
      });
    } catch(e){}

    try {
      const inv = loadInventory();
      const items = inv.items || [];
      invTotal = items.length;
      invCost = items.reduce((s, it) => s + (Number(it.cost) || 0), 0);
    } catch(e){}

    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set('qs-emp', employees);
    set('qs-vac', onVac);
    set('qs-sick', onSick);
    set('qs-inv', invTotal);

    const fmt = n => new Intl.NumberFormat('uk-UA').format(Math.round(n));
    const costEl = document.getElementById('qs-cost');
    if (costEl) costEl.textContent = fmt(invCost) + ' ₴';
  }

  /* --- Тема --- */
  function initTheme() {
    const KEY = 'nexus_theme_v1';
    let current = localStorage.getItem(KEY) || 'auto';
    document.documentElement.setAttribute('data-theme', current);

    const updateIcon = () => {
      const icons = { light: '☀️', dark: '🌙', auto: '🌗' };
      document.querySelectorAll('.portal-theme-btn').forEach(b => b.textContent = icons[current] || '🌗');
    };
    const MODES = ['light', 'dark', 'auto'];
    document.querySelectorAll('.portal-theme-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = MODES.indexOf(current);
        current = MODES[(idx + 1) % MODES.length];
        document.documentElement.setAttribute('data-theme', current);
        localStorage.setItem(KEY, current);
        updateIcon();
      });
    });
    updateIcon();
  }

  /* --- Professional module transition --- */
  function ensureTransit() {
    let el = document.getElementById('nx-transit');
    if (el) return el;
    if (!document.getElementById('nx-transit-css')) {
      const st = document.createElement('style');
      st.id = 'nx-transit-css';
      st.textContent =
        '#nx-transit{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;' +
        'background:rgba(8,12,20,.72);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);opacity:0;pointer-events:none;transition:opacity .28s ease}' +
        '#nx-transit.is-on{opacity:1;pointer-events:auto}' +
        '.nx-transit-card{background:#0f1623;border:1px solid rgba(255,255,255,.08);border-radius:18px;padding:28px 36px;min-width:260px;text-align:center;' +
        'box-shadow:0 24px 64px rgba(0,0,0,.45);transform:translateY(12px) scale(.97);transition:transform .32s cubic-bezier(.22,1,.36,1)}' +
        '#nx-transit.is-on .nx-transit-card{transform:none}' +
        '.nx-transit-ico{width:48px;height:48px;margin:0 auto 14px;border-radius:14px;background:linear-gradient(145deg,#1a6bb5,#0a355c);' +
        'display:flex;align-items:center;justify-content:center;font-size:22px;box-shadow:0 8px 24px rgba(15,76,129,.35)}' +
        '.nx-transit-label{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.12em;color:#6b7c94;margin-bottom:6px}' +
        '.nx-transit-title{font-size:17px;font-weight:700;color:#e8eef6;letter-spacing:-.02em;margin-bottom:16px}' +
        '.nx-transit-bar{height:2px;width:120px;margin:0 auto;background:rgba(255,255,255,.08);border-radius:2px;overflow:hidden}' +
        '.nx-transit-bar>i{display:block;height:100%;width:0;background:linear-gradient(90deg,#1a6bb5,#3b82f6,#0d9488);border-radius:2px;animation:nxBar .55s cubic-bezier(.4,0,.2,1) forwards}' +
        '@keyframes nxBar{to{width:100%}}';
      document.head.appendChild(st);
    }
    el = document.createElement('div');
    el.id = 'nx-transit';
    el.innerHTML = '<div class="nx-transit-card"><div class="nx-transit-ico" id="nx-transit-ico">N</div>' +
      '<div class="nx-transit-label">NEXUS</div><div class="nx-transit-title" id="nx-transit-title">Завантаження…</div>' +
      '<div class="nx-transit-bar"><i></i></div></div>';
    document.body.appendChild(el);
    return el;
  }

  function navigateTransition(href, label, icon) {
    if (!href || href === '#' || href.indexOf('javascript:') === 0) return;
    if (window.NexusNavigate) {
      window.NexusNavigate(href, label, icon);
      return;
    }
    const ov = ensureTransit();
    const title = document.getElementById('nx-transit-title');
    const ico = document.getElementById('nx-transit-ico');
    if (title) title.textContent = label || 'Перехід…';
    if (ico) ico.textContent = icon || 'N';
    const bar = ov.querySelector('.nx-transit-bar > i');
    if (bar) { bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = ''; }
    ov.classList.add('is-on');
    setTimeout(() => { location.href = href; }, 480);
  }

  /* --- Редиректы --- */
  function initModuleCards() {
    document.querySelectorAll('.pmodule--soon').forEach(card => {
      card.addEventListener('click', (e) => {
        e.preventDefault();
        const name = card.querySelector('.pmodule__title')?.textContent || 'Модуль';
        alert(`🔧 ${name}\n\nЦей модуль знаходиться у розробці.\nЗ'явиться найближчим часом.`);
      });
    });

    document.querySelectorAll('.pmodule[data-auth="1"], .qstat[data-auth="1"], .nexus-nav-item[href], a.cabinet-card__link[href]').forEach(card => {
      card.addEventListener('click', (e) => {
        const href = card.getAttribute('href');
        if (!href || href === '#') return;
        const user = getCurrentUser();
        if (!user && card.getAttribute('data-auth') === '1') {
          e.preventDefault();
          try { sessionStorage.setItem('nexus_redirect_after_login', href); } catch (err) {}
          setAuthMode('login');
          showAuth('🔒 Увійдіть, щоб відкрити модуль');
          return;
        }
        if (href.indexOf('.html') !== -1) {
          e.preventDefault();
          const label =
            (card.querySelector('.nexus-nav-label') || {}).textContent ||
            (card.querySelector('.pmodule__title') || {}).textContent ||
            (card.querySelector('.qstat__label') || {}).textContent ||
            card.textContent.trim().replace(/→/g, '').trim() ||
            'Модуль';
          const icon =
            (card.querySelector('.nexus-nav-icon') || {}).textContent ||
            (card.querySelector('.pmodule__icon') || {}).textContent ||
            (card.querySelector('.qstat__icon') || {}).textContent ||
            'N';
          navigateTransition(href, String(label).trim(), String(icon || 'N').trim().slice(0, 3));
        }
      });
    });
  }

  /* --- Версія проєкту у футері --- */
  function renderVersion() {
    const el = document.getElementById('portal-version');
    if (el) el.textContent = 'NEXUS ENGENEERING · Головна v' + PORTAL_VERSION;
  }


  function bindUsersMenu() {
    const btn = document.getElementById('portal-menu-users');
    if (btn) btn.onclick = () => openUsersModal();
  }
  function bindBackupMenu() {
    const backupBtn = document.getElementById('portal-menu-backup');
    if (backupBtn) backupBtn.onclick = () => {
      closeUserMenu();
      if (window.NexusCore && NexusCore.exportAll) NexusCore.exportAll();
      else alert('NexusCore не завантажено');
    };
    const restoreBtn = document.getElementById('portal-menu-restore');
    const restoreFile = document.getElementById('portal-restore-file');
    if (restoreBtn && restoreFile) {
      restoreBtn.onclick = () => { closeUserMenu(); restoreFile.click(); };
      restoreFile.onchange = () => {
        const f = restoreFile.files && restoreFile.files[0];
        if (!f) return;
        if (!confirm('Відновити дані з бекапу? Поточні дані NEXUS буде замінено.')) {
          restoreFile.value = '';
          return;
        }
        if (!window.NexusCore || !NexusCore.importAll) {
          alert('NexusCore не завантажено');
          restoreFile.value = '';
          return;
        }
        NexusCore.importAll(f).then(n => {
          alert('Відновлено ключів: ' + n + '. Сторінку буде оновлено.');
          location.reload();
        }).catch(e => alert('Помилка відновлення: ' + e.message));
        restoreFile.value = '';
      };
    }
  }


  function renderOnboarding() {
    const box = document.getElementById('nexus-onboarding');
    if (!box) return;
    const user = getCurrentUser();
    if (!user) { box.hidden = true; return; }
    if (sessionStorage.getItem('nexus_onboarding_hide') === '1') { box.hidden = true; return; }

    function loadJson(key, fb) {
      try {
        if (window.NexusCore && NexusCore.read) return NexusCore.read(key, fb);
        const r = localStorage.getItem(key);
        return r ? JSON.parse(r) : fb;
      } catch (e) { return fb; }
    }
    const hr = window.NexusCore?.readHR?.({ employees: [] }) || { employees: [] };
    const emps = Array.isArray(hr.employees) ? hr.employees : [];
    const docs = loadJson('nexus_documents_v1', { docs: [] });
    const docList = Array.isArray(docs.docs) ? docs.docs : [];
    const proj = loadJson('nexus_projects_v1', { projects: [] });
    const projects = Array.isArray(proj.projects) ? proj.projects : [];
    let linked = false;
    try { linked = !!findLinkedEmployee(user); } catch (e) {}

    const steps = [
      { ok: emps.length > 0, html: '<a href="hr.html">Додайте співробітників</a> у кадровому обліку' },
      { ok: linked, html: '<a href="hr.html#settings">Прив’яжіть користувача</a> до картки співробітника' },
      { ok: projects.length > 0, html: '<a href="projects.html">Створіть проект</a>' },
      { ok: docList.some(d => d.type === 'contract'), html: '<a href="documents.html">Додайте договір</a> і прив’яжіть до проекту' },
      { ok: !!(window.NexusCore && NexusCore.getLastBackupAt && NexusCore.getLastBackupAt()), html: 'Зробіть <b>повний бекап</b> (кнопка нижче або Ctrl+Shift+B)' }
    ];
    if (steps.every(s => s.ok)) { box.hidden = true; return; }
    box.hidden = false;
    const list = document.getElementById('onboarding-list');
    if (list) {
      list.innerHTML = steps.map(s =>
        '<li class="' + (s.ok ? 'done' : '') + '">' + (s.ok ? '✓ ' : '') + s.html + '</li>'
      ).join('');
    }
    const st = document.getElementById('onboarding-storage');
    if (st && window.NexusCore && NexusCore.getStorageStats) {
      const s = NexusCore.getStorageStats();
      let msg = 'Сховище: ~' + s.mb + ' МБ (' + s.pct + '% від типового ліміту)';
      if (s.warning) msg += ' — бажано зробити бекап';
      st.textContent = msg;
      st.style.color = s.critical ? '#ef4444' : s.warning ? '#d97706' : '';
    }
    const hideBtn = document.getElementById('onboarding-hide');
    if (hideBtn) hideBtn.onclick = () => {
      sessionStorage.setItem('nexus_onboarding_hide', '1');
      box.hidden = true;
    };
    const bak = document.getElementById('onboarding-backup');
    if (bak) bak.onclick = () => {
      if (window.NexusCore && NexusCore.exportAll) NexusCore.exportAll();
      setTimeout(renderOnboarding, 400);
    };
  }

  async function initCompanySwitcher() {
    const host = document.getElementById('portal-company-switcher');
    if (!host || !window.nexusSupabase) return;
    try {
      const { data: companies, error } = await window.nexusSupabase.rpc('nexus_list_my_companies');
      if (error) throw error;
      const rows = Array.isArray(companies) ? companies : [];
      host.replaceChildren();
      if (!rows.length) return;

      const label = document.createElement('label');
      label.htmlFor = 'portal-company-select';
      label.textContent = 'Фірма';
      const select = document.createElement('select');
      select.id = 'portal-company-select';
      select.setAttribute('aria-label', 'Оберіть фірму');

      const storedTenant = localStorage.getItem('nexus_active_tenant_id') || '';
      const storedCompany = localStorage.getItem('nexus_active_company_id') || '';
      const active = rows.find(c => c.company_id === storedCompany)
        || rows.find(c => c.tenant_id === storedTenant);

      if (!active) {
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Оберіть фірму';
        placeholder.disabled = true;
        placeholder.selected = true;
        select.appendChild(placeholder);
      }

      rows.forEach(company => {
        const option = document.createElement('option');
        option.value = company.company_id || '';
        option.dataset.tenant = company.tenant_id || '';
        option.dataset.name = company.company_name || company.name || '';
        option.textContent = company.company_name || company.name || 'Фірма';
        option.selected = !!active && active.company_id === company.company_id;
        select.appendChild(option);
      });

      select.addEventListener('change', event => {
        const option = event.target.options[event.target.selectedIndex];
        if (!option || !option.value || !option.dataset.tenant) return;
        localStorage.setItem('nexus_active_company_id', option.value);
        localStorage.setItem('nexus_active_tenant_id', option.dataset.tenant);
        localStorage.setItem('nexus_active_company_name', option.dataset.name || option.textContent);
        location.reload();
      });
      host.append(label, select);
    } catch (error) {
      console.warn('[NEXUS] Не вдалося завантажити список фірм:', error);
      host.textContent = 'Фірма недоступна';
      host.title = error?.message || String(error);
    }
  }

  async function init() {
    // При відкритті index — спочатку вікно входу «Вхід до системи NEXUS».
    // Після успішної авторизації показується головна сторінка порталу.
    initTheme();
    initModuleCards();
    tickClock();
    setInterval(tickClock, 30000);
    setInterval(renderQuickStats, 10000);

    if (!(await initAuthGate())) return;
    await initCompanySwitcher();
    renderVersion();
    renderGreeting();
    renderUser();
    bindBackupMenu();
    bindUsersMenu();
    applyModuleAccess();
    renderQuickStats();
    try { renderCabinet(); } catch (e) {}
  }


  /* --- Module access --- */
  let editingUserId = null;
  let managedUsers = [];

  function moduleDefs() {
    if (window.NexusCore && NexusCore.MODULE_DEFS) return NexusCore.MODULE_DEFS;
    return [
      { id: 'dashboard', title: 'Дашборд' },
      { id: 'hr', title: 'Кадровий облік' },
      { id: 'inventory', title: 'Інвентар' },
      { id: 'fleet', title: 'Авто і паливо' },
      { id: 'documents', title: 'Документообіг' },
      { id: 'projects', title: 'Проекти' },
      { id: 'tasks', title: 'Задачі' },
      { id: 'finance', title: 'Фінанси' },
      { id: 'crm', title: 'CRM — Клієнти' },
      { id: 'calendar', title: 'Календар' },
      { id: 'mail', title: 'Пошта' },
      { id: 'reports', title: 'Звіти' },
      { id: 'audit', title: 'Аудит / Логи' },
      { id: 'warehouse', title: 'Склад' }
    ];
  }

  function userCanModule(user, modId) {
    if (!user) return false;
    if (user.role === 'admin') return true;
    if (window.NexusCore && NexusCore.hasModuleAccess) return NexusCore.hasModuleAccess(modId, user);
    const mods = Array.isArray(user.modules) ? user.modules : [];
    return mods.includes('*') || mods.includes(modId);
  }

  function applyModuleAccess() {
    const user = getCurrentUser();
    document.querySelectorAll('[data-module]').forEach(el => {
      const mod = el.getAttribute('data-module');
      if (!mod) return;
      const ok = userCanModule(user, mod);
      if (ok) {
        el.classList.remove('is-locked');
        el.style.display = '';
        if (el.tagName === 'A') el.removeAttribute('aria-disabled');
      } else {
        el.classList.add('is-locked');
        el.style.display = 'none';
      }
    });
  }

  function openUsersModal() {
    const user = getCurrentUser();
    if (!user || user.role !== 'admin') {
      alert('Керувати користувачами може лише адміністратор');
      return;
    }
    closeUserMenu();
    cancelUserForm();
    
    // Показываем загрузку перед запросом
    const el = document.getElementById('users-list');
    if (el) el.innerHTML = '<div class="tm">Завантаження списку користувачів...</div>';
    
    const m = document.getElementById('users-modal');
    if (m) m.classList.add('open');
    
    // Вызываем асинхронную отрисовку
    renderUsersList();
  }
  function closeUsersModal() {
    const m = document.getElementById('users-modal');
    if (m) m.classList.remove('open');
    cancelUserForm();
  }

  // ОБНОВЛЕННАЯ ФУНКЦИЯ: Теперь она скачивает данные из Supabase
  async function renderUsersList() {
    const el = document.getElementById('users-list');
    if (!el) return;
    el.innerHTML = '<div class="tm">Завантаження списку користувачів...</div>';
    let employeeLinksAvailable = true;
    let employeeLinksError = '';
    try {
      const result = await nexusAuth.manageUsers({ action: 'list' });
      managedUsers = Array.isArray(result.users) ? result.users : [];
    } catch (e) {
      console.error('[NEXUS] Не вдалося завантажити користувачів:', e);
      el.innerHTML = '<div class="tm">Помилка завантаження користувачів: ' + escHtml(e.message || e) + '</div>';
      return;
    }

    // Привʼязки співробітників — додаткова функція. Їхня помилка
    // не повинна блокувати відкриття списку, створення або редагування користувачів.
    try {
      const links = await nexusData.listUserEmployeeLinks();
      const linkByUser = new Map((links || []).map(link => [link.user_id, link.employee_id]));
      managedUsers = managedUsers.map(item => ({ ...item, employeeId: linkByUser.get(item.id) || null }));
    } catch (e) {
      employeeLinksAvailable = false;
      employeeLinksError = String(e?.message || e);
      console.warn('[NEXUS] Не вдалося завантажити привʼязки співробітників:', e);
      // Не підміняємо невідомі привʼязки порожніми та не дозволяємо їх змінювати.
    }

    const emps = loadHrEmployees();
    const empMap = {};
    emps.forEach(e => { empMap[e.id] = e; });
    const roleMap = { admin: 'Адміністратор', manager: 'Менеджер', viewer: 'Перегляд' };
    
    if (!managedUsers.length) {
      el.innerHTML = '<div class="tm">Користувачів немає</div>';
      return;
    }
    
    let h = employeeLinksAvailable ? '' : '<div class="tm" style="margin-bottom:10px">Список користувачів доступний. Привʼязки до співробітників тимчасово недоступні: ' + escHtml(employeeLinksError) + '</div>';
    h += '<table class="users-table"><thead><tr><th>Логін</th><th>ПІБ</th><th>Співробітник (активна фірма)</th><th>Роль</th><th>Модулі</th><th></th></tr></thead><tbody>';
    managedUsers.forEach(u => {
      let modsLabel;
      if (u.role === 'admin' || (Array.isArray(u.modules) && u.modules.includes('*'))) {
        modsLabel = 'Усі модулі';
      } else if (Array.isArray(u.modules) && u.modules.length) {
        const titles = moduleDefs().filter(m => u.modules.includes(m.id)).map(m => m.title);
        modsLabel = titles.length ? titles.join(', ') : '—';
      } else {
        modsLabel = 'Усі (за замовч.)';
      }
      const taken = new Set(managedUsers.filter(other => other.id !== u.id && other.employeeId).map(other => other.employeeId));
      const employeeOptions = '<option value="">— не привʼязано —</option>' + emps.map(employee => {
        const disabled = taken.has(employee.id) ? ' disabled' : '';
        const selected = u.employeeId === employee.id ? ' selected' : '';
        return '<option value="' + escHtml(employee.id) + '"' + selected + disabled + '>' +
          escHtml(employee.fullName + (employee.position ? ' — ' + employee.position : '') + (taken.has(employee.id) ? ' (вже привʼязаний)' : '')) +
          '</option>';
      }).join('');
      const employeeCell = employeeLinksAvailable
        ? '<select id="u-employee-link-' + escHtml(u.id) + '" class="form-control" style="max-width:230px">' +
          employeeOptions + '</select> <button class="btn bs bsm" type="button" onclick="Portal.saveEmployeeLink(\'' + u.id + '\')">Зберегти</button>'
        : '<span class="tm">Недоступно</span>';
      const actions = u.id === (getCurrentUser() || {}).id || u.status === 'suspended'
        ? ''
        : '<button class="btn bs bsm" type="button" onclick="Portal.editUser(\'' + u.id + '\')">✏️</button> ' +
          '<button class="btn bd bsm" type="button" onclick="Portal.deleteUser(\'' + u.id + '\')">×</button>';
      h += '<tr>' +
        '<td><b>' + escHtml(u.username) + '</b></td>' +
        '<td>' + escHtml(u.fullName || '—') + '</td>' +
        '<td>' + employeeCell + '</td>' +
        '<td>' + escHtml(roleMap[u.role] || u.role) + (u.status === 'suspended' ? ' · Вимкнено' : '') + '</td>' +
        '<td style="max-width:220px">' + escHtml(modsLabel) + '</td>' +
        '<td style="white-space:nowrap">' + actions + '</td></tr>';
    });
    h += '</tbody></table>';
    el.innerHTML = h;
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function renderModuleChecks(selected, lockedAll) {
    const host = document.getElementById('u-modules');
    if (!host) return;
    if (lockedAll) {
      host.innerHTML = '<div class="tsm tmu">Адміністратор має доступ до всіх модулів автоматично.</div>';
      return;
    }
    const sel = new Set(selected || []);
    host.innerHTML = moduleDefs().map(m => {
      const checked = !selected || !selected.length || sel.has(m.id) || sel.has('*') ? ' checked' : '';
      return '<label><input type="checkbox" data-mod="' + m.id + '"' + checked + '> ' + escHtml(m.title) + '</label>';
    }).join('');
  }

  function loadHrEmployees() {
    try {
      const hr = window.NexusCore?.readHR?.({}) || {};
      const emps = Array.isArray(hr.employees) ? hr.employees : [];
      return emps
        .filter(e => e && e.id && e.fullName)
        .slice()
        .sort((a, b) => String(a.fullName).localeCompare(String(b.fullName), 'uk'));
    } catch (e) { return []; }
  }

  function fillEmployeeSelect(selectedId) {
    const sel = document.getElementById('u-employee');
    if (!sel) return;
    const emps = loadHrEmployees();
    const taken = new Set(
      managedUsers
        .filter(u => u.employeeId && u.id !== editingUserId)
        .map(u => u.employeeId)
    );
    sel.innerHTML = '<option value="">— оберіть співробітника —</option>' +
      emps.map(e => {
        const used = taken.has(e.id) ? ' (вже привʼязаний)' : '';
        const dis = taken.has(e.id) ? ' disabled' : '';
        const pos = e.position ? ' — ' + e.position : '';
        return '<option value="' + escHtml(e.id) + '"' + dis +
          (selectedId === e.id ? ' selected' : '') + '>' +
          escHtml(e.fullName + pos + used) + '</option>';
      }).join('');
    if (selectedId) sel.value = selectedId;
    if (!emps.length) {
      sel.innerHTML = '<option value="">Немає співробітників у кадровому обліку</option>';
    }
  }

  function onEmployeeSelect() {
    const sel = document.getElementById('u-employee');
    const nameEl = document.getElementById('u-name');
    if (!sel || !nameEl) return;
    const id = sel.value;
    if (!id) return;
    const emp = loadHrEmployees().find(e => e.id === id);
    if (emp && emp.fullName) {
      nameEl.value = emp.fullName;
    }
  }

  function openUserForm() {
    editingUserId = null;
    document.getElementById('user-form-wrap').style.display = '';
    document.getElementById('user-form-title').textContent = 'Новий користувач';
    document.getElementById('u-login').value = '';
    document.getElementById('u-login').disabled = false;
    document.getElementById('u-name').value = '';
    document.getElementById('u-role').value = 'manager';
    document.getElementById('u-role').disabled = false;
    document.getElementById('u-pass').value = '';
    document.getElementById('u-pass-hint').textContent = '* (мін. 8 символів)';
    fillEmployeeSelect('');
    renderModuleChecks(moduleDefs().map(m => m.id), false);
  }

  function cancelUserForm() {
    editingUserId = null;
    const w = document.getElementById('user-form-wrap');
    if (w) w.style.display = 'none';
  }

  function editUser(id) {
    const u = managedUsers.find(x => x.id === id);
    if (!u) return;
    editingUserId = id;
    document.getElementById('user-form-wrap').style.display = '';
    document.getElementById('user-form-title').textContent = 'Редагувати: ' + u.username;
    document.getElementById('u-login').value = u.username || '';
    document.getElementById('u-login').disabled = true;
    document.getElementById('u-name').value = u.fullName || '';
    document.getElementById('u-role').value = u.role || 'manager';
    document.getElementById('u-role').disabled = id === (getCurrentUser() || {}).id;
    document.getElementById('u-pass').value = '';
    document.getElementById('u-pass-hint').textContent = '(введіть, щоб скинути пароль; мін. 8 символів)';
    fillEmployeeSelect(u.employeeId || '');
    const isAdmin = u.role === 'admin';
    let mods = Array.isArray(u.modules) ? u.modules.slice() : moduleDefs().map(m => m.id);
    if (mods.includes('*')) mods = moduleDefs().map(m => m.id);
    renderModuleChecks(mods, isAdmin);
  }

  function onUserRoleChange() {
    const role = document.getElementById('u-role')?.value || 'manager';
    if (role === 'admin') renderModuleChecks([], true);
    else {
      const checked = [...document.querySelectorAll('#u-modules input[data-mod]:checked')].map(el => el.getAttribute('data-mod'));
      renderModuleChecks(checked.length ? checked : moduleDefs().map(m => m.id), false);
    }
  }

  async function saveUser() {
    const me = getCurrentUser();
    if (!me || me.role !== 'admin') { alert('Лише адміністратор'); return; }
    const isEditing = Boolean(editingUserId);
    const login = (document.getElementById('u-login')?.value || '').trim().toLowerCase();
    const name = (document.getElementById('u-name')?.value || '').trim();
    const role = document.getElementById('u-role')?.value || 'manager';
    const pass = document.getElementById('u-pass')?.value || '';
    const employeeId = (document.getElementById('u-employee')?.value || '').trim();
    
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,30}[a-zA-Z0-9]$/.test(login) || login.includes('..')) {
      alert('Логін має містити 3–32 латинські літери, цифри або символи _ . -; крапка не може бути на краю чи повторюватися');
      return;
    }
    if (!editingUserId && pass.length < 8) { alert('Пароль мінімум 8 символів'); return; }
    if (editingUserId && pass && pass.length < 8) { alert('Новий пароль має містити мінімум 8 символів'); return; }
    const emp = employeeId ? loadHrEmployees().find(e => e.id === employeeId) : null;
    if (employeeId && !emp) { alert('Обраного співробітника не знайдено в кадровому обліку'); return; }
    const takenBy = managedUsers.find(u => u.employeeId === employeeId && employeeId && u.id !== editingUserId);
    if (takenBy) {
      alert('Цей співробітник уже привʼязаний до користувача «' + (takenBy.username || '') + '»');
      return;
    }

    let modules;
    if (role === 'admin') modules = ['*'];
    else {
      modules = [...document.querySelectorAll('#u-modules input[data-mod]:checked')].map(el => el.getAttribute('data-mod'));
      if (!modules.length) { alert('Оберіть хоча б один модуль'); return; }
    }

    const payload = {
      action: editingUserId ? 'update' : 'create',
      userId: editingUserId,
      username: login,
      fullName: name || (emp && emp.fullName) || login,
      employeeId: isEditing ? null : (employeeId || null),
      role,
      modules
    };
    if (!isEditing) payload.password = pass;
    try {
      const result = await nexusAuth.manageUsers(payload);
      if (isEditing && pass) {
        await nexusAuth.manageUsers({ action: 'reset_password', userId: result.userId || editingUserId, password: pass });
      }
      if (window.NexusCore && NexusCore.audit) NexusCore.audit('users.save', 'user', { id: result.userId || editingUserId, role, modules, employeeId });
      cancelUserForm();
      await renderUsersList();
      alert(isEditing ? 'Зміни збережено' : 'Користувача створено. Передайте йому логін і пароль безпечним способом.');
    } catch (e) {
      console.error('[NEXUS] Не вдалося зберегти користувача:', e);
      alert('Не вдалося зберегти користувача: ' + (e.message || e));
    }
  }

  async function saveEmployeeLink(userId) {
    const me = getCurrentUser();
    if (!me || me.role !== 'admin') { alert('Лише адміністратор може змінювати привʼязки'); return; }
    const select = document.getElementById('u-employee-link-' + userId);
    if (!select) return;
    const employeeId = select.value || null;
    const taken = managedUsers.find(item => item.id !== userId && employeeId && item.employeeId === employeeId);
    if (taken) { alert('Цей співробітник уже привʼязаний до користувача «' + (taken.username || '') + '»'); return; }
    try {
      await nexusData.setUserEmployeeLink(userId, employeeId);
      await renderUsersList();
      if (userId === me.id) await renderCabinet();
      alert('Привʼязку до співробітника збережено для активної фірми.');
    } catch (error) {
      alert('Не вдалося зберегти привʼязку: ' + (error.message || error));
    }
  }

  async function deleteUser(id) {
    const me = getCurrentUser();
    if (!me || me.role !== 'admin') return;
    if (id === me.id) { alert('Не можна видалити себе'); return; }
    if (!confirm('Вимкнути обліковий запис? Користувач втратить доступ до системи.')) return;
    try {
      await nexusAuth.manageUsers({ action: 'suspend', userId: id });
      if (window.NexusCore && NexusCore.audit) NexusCore.audit('users.suspend', 'user', { id });
      await renderUsersList();
    } catch (e) {
      console.error('[NEXUS] Не вдалося вимкнути користувача:', e);
      alert('Не вдалося вимкнути користувача: ' + (e.message || e));
    }
  }


  /* ─── Personal Cabinet ─────────────────────────────────────────── */
  function normName(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function findLinkedEmployee(user) {
    if (!user || !user.employeeId) return null;
    let hr = {};
    try { hr = window.NexusCore?.readHR?.({}) || {}; } catch (e) {}
    const employees = Array.isArray(hr.employees) ? hr.employees : [];
    return employees.find(employee => employee && employee.id === user.employeeId) || null;
  }

  function loadJson(key, fallback) {
    try {
      const r = localStorage.getItem(key);
      if (r == null) return fallback;
      return JSON.parse(r);
    } catch (e) { return fallback; }
  }

  function fmtDate(d) {
    if (!d) return '—';
    const s = String(d).slice(0, 10);
    const p = s.split('-');
    if (p.length === 3) return p[2] + '.' + p[1] + '.' + p[0];
    return s;
  }

  function fmtMoney(n) {
    const v = Number(n) || 0;
    return v.toLocaleString('uk-UA', { maximumFractionDigits: 0 }) + ' ₴';
  }

  function statusPill(status) {
    const s = String(status || '').toLowerCase();
    if (/done|завершен|викон|готово|paid|оплач/.test(s)) return '<span class="cab-pill cab-pill--ok">' + escHtml(status) + '</span>';
    if (/progress|в роботі|in_progress|active|актив/.test(s)) return '<span class="cab-pill cab-pill--info">' + escHtml(status) + '</span>';
    if (/overdue|просроч|danger|cancel/.test(s)) return '<span class="cab-pill cab-pill--danger">' + escHtml(status) + '</span>';
    if (/todo|new|нов|очік|wait|pending/.test(s)) return '<span class="cab-pill cab-pill--warn">' + escHtml(status) + '</span>';
    return '<span class="cab-pill cab-pill--info">' + escHtml(status || '—') + '</span>';
  }

  async function renderCabinet() {
    const user = getCurrentUser();
    if (!user) return;
    const bodyIds = ['cab-tasks-body','cab-fleet-body','cab-inventory-body','cab-docs-body','cab-projects-body','cab-calendar-body','cab-mail-body','cab-notify-body','cab-hr-body','cab-mentions-body'];
    bodyIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = '<div class="cabinet-empty">Завантаження з Supabase…</div>';
    });

    try {
      if (!window.nexusData?.listCabinetData) throw new Error('Сервіс персонального кабінету ще не завантажено');
      const data = await nexusData.listCabinetData();
      if ((getCurrentUser() || {}).id !== user.id) return;
      const unavailableSections = Object.keys(data.accessErrors || {});
      if (unavailableSections.length) console.warn('[NEXUS] Частина розділів кабінету недоступна за правами:', data.accessErrors);

      const tenantId = data.tenantId;
      const link = (data.employeeLinks || []).find(x => x.user_id === user.id && x.tenant_id === tenantId);
      const empId = link?.employee_id || null;
      const emp = empId ? (data.employees || []).find(x => x.id === empId) : null;
      const employeeName = String(emp?.full_name || user.fullName || '').trim();
      const norm = value => String(value || '').toLocaleLowerCase('uk-UA').replace(/\\s+/g, ' ').trim();
      const accountName = user.fullName && norm(user.fullName) !== norm(user.username) ? user.fullName : '';
      const hasMention = value => {
        const hay = norm(value);
        if (!hay) return false;
        const names = [emp?.full_name, accountName].filter(Boolean).map(norm).filter(x => x.length >= 4);
        return names.some(name => hay.includes(name) || hay.includes('@' + name));
      };
      const fmt = value => fmtDate(value);
      const row = (icon, title, meta) =>
        '<div class="cab-row"><div class="cab-row__icon">' + icon + '</div><div class="cab-row__main"><div class="cab-row__title">' +
        escHtml(title || 'Запис') + '</div><div class="cab-row__meta">' + meta + '</div></div></div>';
      const renderList = (id, items, empty, renderItem, limit=10) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.innerHTML = items.length
          ? items.map(renderItem).join('')
          : '<div class="cabinet-empty">' + empty + '</div>';
      };
      const taskComments = data.taskComments || [];
      const commentsByTask = new Map();
      taskComments.forEach(comment => {
        if (!commentsByTask.has(comment.task_id)) commentsByTask.set(comment.task_id, []);
        commentsByTask.get(comment.task_id).push(comment);
      });
      const tasks = data.tasks || [];
      const myTasks = tasks.filter(task => {
        const comments = commentsByTask.get(task.id) || [];
        const content = [task.title, task.description, task.metadata?.localData?.description].join(' ');
        return (empId && (task.assignee_id === empId || task.metadata?.localData?.employeeId === empId))
          || task.reporter_id === user.id
          || hasMention(content)
          || comments.some(comment => comment.author_id === user.id || hasMention(comment.body));
      });
      const openTasks = myTasks.filter(task => !/done|completed|заверш|викон|cancel|скас/i.test(String(task.status || '')));
      renderList('cab-tasks-body', myTasks,
        emp ? 'Немає задач, повʼязаних з вами' : 'Спочатку адміністратор має привʼязати ваш обліковий запис до співробітника в «Користувачі та доступ».',
        task => {
          const comments = commentsByTask.get(task.id) || [];
          const reason = empId && task.assignee_id === empId ? 'Виконавець'
            : task.reporter_id === user.id ? 'Автор'
            : comments.some(c => c.author_id === user.id) ? 'Ваш коментар' : 'Згадка';
          return row('📌', task.title, statusPill(task.status || 'todo') + ' · ' + reason +
            (task.deadline ? ' · до ' + fmt(task.deadline) : ''));
        }, 12);
      const badgeTasks = document.getElementById('nav-badge-tasks');
      if (badgeTasks) { badgeTasks.hidden = !openTasks.length; if (openTasks.length) badgeTasks.textContent = String(openTasks.length); }

      const approvalRows = data.documentApprovals || [];
      const versionRows = data.documentVersions || [];
      const approvedDocumentIds = new Set(approvalRows.filter(item =>
        item.approver_id === user.id || (empId && item.approver_id === empId) || hasMention(item.comment)).map(item => item.document_id));
      const versionDocumentIds = new Set(versionRows.filter(item =>
        item.created_by === user.id || hasMention(item.file_name)).map(item => item.document_id));
      const documents = (data.documents || []).filter(doc =>
        (empId && (doc.responsible_employee_id === empId || doc.metadata?.localData?.employeeId === empId)) ||
        doc.created_by === user.id || approvedDocumentIds.has(doc.id) || versionDocumentIds.has(doc.id) ||
        hasMention([doc.name, doc.number, JSON.stringify(doc.metadata || {})].join(' ')));
      renderList('cab-docs-body', documents, emp ? 'Документів, повʼязаних з вами, поки немає' : 'Немає привʼязки до співробітника',
        doc => row('📄', doc.name || doc.number || doc.type || 'Документ',
          escHtml(doc.type || '') + ' · ' + fmt(doc.document_date || doc.created_at) + (doc.status ? ' · ' + escHtml(doc.status) : '')), 10);

      const projectMembers = data.projectMembers || [];
      const projects = data.projects || [];
      const memberProjectIds = new Set(projectMembers.filter(x => empId && x.employee_id === empId).map(x => x.project_id));
      const taskProjectIds = new Set(myTasks.map(x => x.project_id).filter(Boolean));
      const myProjects = projects.filter(project => memberProjectIds.has(project.id) || taskProjectIds.has(project.id) ||
        (empId && project.manager_id === empId) || (project.created_by === user.id || project.updated_by === user.id) ||
        hasMention([project.name, project.code, project.description, JSON.stringify(project.metadata || {})].join(' ')));
      const projectMap = new Map(projects.map(project => [project.id, project]));
      renderList('cab-projects-body', myProjects, emp ? 'Ви поки не привʼязані до проектів' : 'Немає привʼязки до співробітника',
        project => row('◇', [project.code, project.name].filter(Boolean).join(' — ') || 'Проект',
          statusPill(project.status || 'active') + (memberProjectIds.has(project.id) ? ' · Учасник' : '')), 10);

      const crmActivities = (data.crmActivities || []).filter(activity =>
        (empId && (activity.employee_id === empId || activity.metadata?.employeeId === empId)) || hasMention([activity.subject, activity.description, JSON.stringify(activity.metadata || {})].join(' ')));
      const crmDeals = (data.crmDeals || []).filter(deal =>
        (empId && deal.responsible_employee_id === empId) || hasMention([deal.name, JSON.stringify(deal.metadata || {})].join(' ')));
      const crmParties = (data.crmParties || []).filter(party =>
        (empId && party.responsible_employee_id === empId) || party.created_by === user.id ||
        hasMention([party.name, JSON.stringify(party.metadata || {})].join(' ')));
      const mentionedComments = taskComments.filter(comment => comment.author_id === user.id || hasMention(comment.body));
      const requestComments = (data.hrRequestComments || []).filter(comment => comment.author_id === user.id || hasMention(comment.body));
      const inventoryMovements = (data.inventoryMovements || []).filter(item =>
        (empId && (item.from_employee_id === empId || item.to_employee_id === empId)) ||
        item.created_by === user.id || hasMention(item.comment));
      const mentionedTasks = tasks.filter(task => hasMention([task.title, task.description].join(' ')));
      const mentionItems = [
        ...mentionedComments.map(comment => {
          const task = tasks.find(x => x.id === comment.task_id);
          return { date: comment.created_at, title: task?.title || 'Коментар до задачі', text: comment.body, kind: 'Коментар' };
        }),
        ...mentionedTasks.map(task => ({ date: task.updated_at || task.created_at, title: task.title, text: task.description, kind: 'Згадка в задачі' })),
        ...crmActivities.map(activity => ({ date: activity.activity_date || activity.created_at, title: activity.subject || 'CRM активність', text: activity.description, kind: 'CRM' })),
        ...crmDeals.map(deal => ({ date: deal.updated_at || deal.created_at, title: deal.name, text: deal.stage, kind: 'CRM угода' })),
        ...crmParties.map(party => ({ date: party.updated_at || party.created_at, title: party.name, text: party.status, kind: 'CRM контрагент' })),
        ...requestComments.map(comment => ({ date: comment.created_at, title: 'Коментар до кадрової заявки', text: comment.body, kind: 'HR коментар' }))
      ];
      mentionItems.sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')));
      inventoryMovements.forEach(item => mentionItems.push({ date:item.created_at, title:'Рух інвентарю', text:item.comment || item.type, kind:'Інвентар' }));
      renderList('cab-mentions-body', mentionItems, 'Згадок і коментарів, повʼязаних з вами, не знайдено',
        item => row('＠', item.title, escHtml(item.kind) + ' · ' + fmt(item.date) + (item.text ? ' · ' + escHtml(item.text).slice(0,120) : '')), 12);

      const vehicles = data.vehicles || [];
      const myVehicles = vehicles.filter(vehicle => (empId &&
        (vehicle.employee_id === empId || vehicle.metadata?.localData?.employeeId === empId)) ||
        hasMention([vehicle.plate_number, vehicle.make, vehicle.model, JSON.stringify(vehicle.metadata || {})].join(' ')));
      const vehicleIds = new Set(myVehicles.map(vehicle => vehicle.id));
      const serviceRecords = (data.serviceRecords || []).filter(item =>
        vehicleIds.has(item.vehicle_id) || item.created_by === user.id ||
        hasMention([item.description, JSON.stringify(item.metadata || {})].join(' ')));
      const fuel = (data.fuelTransactions || []).filter(item =>
        (empId && (item.employee_id === empId || item.metadata?.localData?.employeeId === empId)) || vehicleIds.has(item.vehicle_id) || item.created_by === user.id || hasMention(JSON.stringify(item.metadata || {})));
      const month = new Date().toISOString().slice(0,7);
      const monthFuel = fuel.filter(item => String(item.transaction_date || '').startsWith(month));
      const liters = monthFuel.reduce((sum,item) => sum + (Number(item.quantity) || 0), 0);
      const fuelAmount = monthFuel.reduce((sum,item) => sum + (Number(item.amount) || 0), 0);
      renderList('cab-fleet-body', myVehicles, emp ? 'На вас не закріплено авто' : 'Немає привʼязки до співробітника',
        vehicle => row('🚗', [vehicle.plate_number, vehicle.make, vehicle.model].filter(Boolean).join(' — '),
          escHtml(vehicle.status || '') + (vehicle.odometer ? ' · ' + Number(vehicle.odometer).toLocaleString('uk-UA') + ' км' : '')), 8);
      const fleetBody = document.getElementById('cab-fleet-body');
      if (fleetBody && myVehicles.length) fleetBody.innerHTML += row('⛽','Паливо за місяць', liters.toFixed(1) + ' л · ' + fmtMoney(fuelAmount));
      if (fleetBody && serviceRecords.length) fleetBody.innerHTML += '<div class="cab-hr-section">Обслуговування авто</div>' +
        serviceRecords.map(item => row('🔧', item.description || 'Сервісний запис',
          fmt(item.service_date) + (item.status ? ' · ' + escHtml(item.status) : ''))).join('');

      const inventoryAssignments = (data.inventoryAssignments || []).filter(item =>
        (empId && item.employee_id === empId) || hasMention(item.note));
      const assignedItemIds = new Set(inventoryAssignments.map(item => item.item_id));
      const inventory = (data.inventoryItems || []).filter(item =>
        (empId && (item.employee_id === empId || item.metadata?.localData?.employeeId === empId || assignedItemIds.has(item.id))) ||
        hasMention([item.name, JSON.stringify(item.metadata || {})].join(' ')));
      renderList('cab-inventory-body', inventory, emp ? 'Закріпленого інвентарю немає' : 'Немає привʼязки до співробітника',
        item => row('📦', item.name, escHtml(item.category || '') + (item.inventory_number ? ' · ' + escHtml(item.inventory_number) : '') +
          (item.serial_number ? ' · s/n ' + escHtml(item.serial_number) : '')), 10);

      const today = new Date().toISOString().slice(0,10);
      const calendarEvents = (data.calendarEvents || []).filter(event =>
        event.owner_user_id === user.id || hasMention([event.title, JSON.stringify(event.metadata || {})].join(' ')));
      const calendarItems = [
        ...calendarEvents.map(event => ({ title:event.title, date:event.start_at, kind:'Подія календаря' })),
        ...myTasks.filter(task => task.deadline && String(task.deadline).slice(0,10) >= today)
          .map(task => ({ title:task.title, date:task.deadline, kind:'Термін задачі' }))
      ].sort((a,b) => String(a.date || '').localeCompare(String(b.date || '')));
      renderList('cab-calendar-body', calendarItems, 'Найближчих подій немає',
        item => row('📅', item.title, fmt(item.date) + ' · ' + item.kind), 10);

      const mail = (data.mailMessages || []).filter(message => (message.to_user_id === user.id || message.from_user_id === user.id) && !message.archived)
        .sort((a,b) => String(b.sent_at || '').localeCompare(String(a.sent_at || '')));
      renderList('cab-mail-body', mail, 'Вхідних повідомлень немає',
        message => row('✉', message.subject || '(без теми)', fmt(message.sent_at) + (message.from_user_id === user.id ? ' · Надіслано' : (message.read_at ? '' : ' · Нове'))), 8);
      const unreadMail = mail.filter(message => message.to_user_id === user.id && !message.read_at).length;
      const badgeMail = document.getElementById('nav-badge-mail');
      if (badgeMail) { badgeMail.hidden = !unreadMail; if (unreadMail) badgeMail.textContent = String(unreadMail); }

      const notifications = (data.notifications || []).filter(item => item.user_id === user.id)
        .sort((a,b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      const unreadNotifications = notifications.filter(item => !item.read_at).length;
      renderList('cab-notify-body', notifications, 'Сповіщень поки немає',
        item => row(item.type === 'error' ? '!' : '◉', item.title || item.message || 'Сповіщення',
          fmt(item.created_at) + (item.read_at ? '' : ' · <span class="cab-pill cab-pill--warn">Нове</span>') +
          (item.message && item.title ? ' · ' + escHtml(item.message) : '')), 12);
      const ntfCount = document.getElementById('portal-notify-count');
      if (ntfCount) { ntfCount.hidden = !unreadNotifications; if (unreadNotifications) ntfCount.textContent = String(unreadNotifications); }
      const badgeCab = document.getElementById('nav-badge-cabinet');
      if (badgeCab) {
        const total = openTasks.length + unreadNotifications + unreadMail;
        badgeCab.hidden = !total;
        if (total) badgeCab.textContent = String(total);
      }

      const requests = (data.hrRequests || []).filter(request =>
        (empId && (request.employee_id === empId || request.form_data?.employeeId === empId)) ||
        request.initiated_by === user.id || hasMention(JSON.stringify(request.form_data || {})));
      const leaveRecords = (data.leaveRecords || []).filter(item =>
        (empId && item.employee_id === empId) || item.approver_id === user.id || item.created_by === user.id ||
        hasMention([item.comment, JSON.stringify(item.metadata || {})].join(' ')));
      const sickLeaveRecords = (data.sickLeaveRecords || []).filter(item => empId && item.employee_id === empId);
      const hrBody = document.getElementById('cab-hr-body');
      if (hrBody) {
        let content = '';
        if (emp) {
          content += '<div class="cab-hr-grid"><div class="cab-hr-block"><div class="cab-hr-label">ПІБ</div><div class="cab-hr-val">' + escHtml(emp.full_name) +
            '</div></div><div class="cab-hr-block"><div class="cab-hr-label">Посада</div><div class="cab-hr-val">' + escHtml(emp.position || '—') +
            '</div></div><div class="cab-hr-block"><div class="cab-hr-label">Прийнято</div><div class="cab-hr-val">' + fmt(emp.hire_date) +
            '</div></div></div>';
          const myTeam = (data.employees || []).filter(item => item.manager_id === empId && !item.archived_at);
          if (myTeam.length) {
            content += '<div class="cab-hr-section">Моя команда</div>' + myTeam.map(item =>
              row('👤', item.full_name, escHtml(item.position || ''))
            ).join('');
          }
        } else if (user.role === 'admin' && (data.employees || []).length) {
          content += '<div class="cabinet-empty" style="text-align:left">Профіль ще не привʼязаний до співробітника цієї фірми. Оберіть свій запис зі списку:</div>' +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0 16px">' +
            '<select id="cab-employee-link" class="form-control" style="max-width:360px"><option value="">— оберіть співробітника —</option>' +
            data.employees.filter(item => !item.archived_at).map(item =>
              '<option value="' + escHtml(item.id) + '">' + escHtml(item.full_name + (item.position ? ' — ' + item.position : '')) + '</option>'
            ).join('') + '</select>' +
            '<button class="btn bs bsm" type="button" onclick="Portal.linkMyEmployee()">Привʼязати</button></div>';
        } else if (!emp) {
          content += '<div class="cabinet-empty">Адміністратор має привʼязати ваш обліковий запис до співробітника в «Користувачі та доступ».</div>';
        }
        content += requests.length ? '<div class="cab-hr-section">Мої кадрові заявки</div>' + requests.map(request =>
          row('📄', request.form_data?.title || request.form_data?.name || 'Кадрова заявка',
            escHtml(request.status || '') + ' · ' + fmt(request.created_at))
        ).join('') : '<div class="cabinet-empty">Кадрових заявок немає</div>';
        if (leaveRecords.length) {
          content += '<div class="cab-hr-section">Відпустки та погодження</div>' + leaveRecords.map(item =>
            row('🌴', item.type || 'Відсутність', fmt(item.start_date) + ' — ' + fmt(item.end_date) + ' · ' + escHtml(item.status || ''))
          ).join('');
        }
        if (sickLeaveRecords.length) {
          content += '<div class="cab-hr-section">Лікарняні</div>' + sickLeaveRecords.map(item =>
            row('＋', 'Лікарняний', fmt(item.start_date) + ' — ' + fmt(item.end_date) + ' · ' + escHtml(item.status || ''))
          ).join('');
        }
        hrBody.innerHTML = content;
      }

      const statsEl = document.getElementById('cabinet-quick-stats');
      if (statsEl) statsEl.innerHTML =
        '<div class="cab-stat"><div class="cab-stat__label">Повʼязані задачі</div><div class="cab-stat__value cab-stat__value--blue">' + myTasks.length + '</div></div>' +
        '<div class="cab-stat"><div class="cab-stat__label">Авто</div><div class="cab-stat__value cab-stat__value--orange">' + myVehicles.length + '</div></div>' +
        '<div class="cab-stat"><div class="cab-stat__label">Інвентар</div><div class="cab-stat__value cab-stat__value--green">' + inventory.length + '</div></div>' +
        '<div class="cab-stat"><div class="cab-stat__label">Документи</div><div class="cab-stat__value">' + documents.length + '</div></div>' +
        '<div class="cab-stat"><div class="cab-stat__label">Проекти</div><div class="cab-stat__value cab-stat__value--purple">' + myProjects.length + '</div></div>' +
        '<div class="cab-stat"><div class="cab-stat__label">Непрочитані</div><div class="cab-stat__value">' + (unreadNotifications + unreadMail) + '</div></div>';

      const titleEl = document.getElementById('cabinet-title');
      if (titleEl) titleEl.textContent = 'Мій кабінет';
      const subEl = document.getElementById('cabinet-subtitle');
      if (subEl) subEl.textContent = (emp ? emp.fullName + (emp.position ? ' · ' + emp.position : '') : user.fullName || user.username) +
        ' — персональна інформація активної фірми';
    } catch (error) {
      console.error('[NEXUS] Помилка завантаження персонального кабінету:', error);
      bodyIds.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = '<div class="cabinet-empty">Не вдалося завантажити дані: ' + escHtml(error.message || error) + '</div>';
      });
    }
  }

  async function linkMyEmployee() {
    const user = getCurrentUser();
    const select = document.getElementById('cab-employee-link');
    if (!user || user.role !== 'admin' || !select) return;
    if (!select.value) { alert('Оберіть співробітника зі списку'); return; }
    try {
      await nexusData.setUserEmployeeLink(user.id, select.value);
      await renderCabinet();
      alert('Ваш профіль привʼязано до співробітника в активній фірмі.');
    } catch (error) {
      alert('Не вдалося привʼязати профіль: ' + (error.message || error));
    }
  }

  async function markNotificationsRead() {
    try {
      if (!window.nexusData?.markMyNotificationsRead) throw new Error('Сервіс сповіщень не підключено');
      await nexusData.markMyNotificationsRead();
      await renderCabinet();
    } catch (error) {
      alert('Не вдалося позначити сповіщення прочитаними: ' + (error.message || error));
    }
  }

  function bindCabinetUi() {
    const markBtn = document.getElementById('cab-notify-mark');
    if (markBtn) markBtn.onclick = markNotificationsRead;
    const ntfBtn = document.getElementById('portal-notify-btn');
    if (ntfBtn) ntfBtn.onclick = () => {
      const el = document.getElementById('cab-notify');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    const sideLogout = document.getElementById('sidebar-logout-btn');
    if (sideLogout) sideLogout.onclick = () => logout();
    const sideTheme = document.getElementById('sidebar-theme-btn');
    if (sideTheme) {
      sideTheme.onclick = () => {
        const btn = document.querySelector('.portal-theme-btn');
        if (btn) btn.click();
      };
    }
    const toggle = document.getElementById('sidebar-toggle');
    if (toggle) {
      toggle.onclick = () => {
        document.querySelector('.nexus-shell')?.classList.toggle('sidebar-open');
      };
    }
  }

  /* patch init to also render cabinet */
  function initCabinetHooks() {
    bindCabinetUi();
    const user = getCurrentUser();
    if (user) {
      renderSidebarUser(user);
      renderCabinet().catch(e => console.error(e));
    }
  }

  return { init, getCurrentUser, submitAuth, openUsersModal, closeUsersModal, openUserForm, cancelUserForm, editUser, saveUser, saveEmployeeLink, deleteUser, onUserRoleChange, onEmployeeSelect, applyModuleAccess, renderCabinet, findLinkedEmployee, linkMyEmployee, initCabinetHooks };
})();

window.Portal = Portal;

document.addEventListener('DOMContentLoaded', () => {
  Portal.init();
  if (Portal.initCabinetHooks) Portal.initCabinetHooks();
});

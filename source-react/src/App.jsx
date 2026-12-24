import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import Login from './components/Login.jsx';
import ThemeToggle from './components/ThemeToggle.jsx';
import Notice from './components/Notice.jsx';
import Icon from './components/Icon.jsx';
import { OFFLINE_PHOTO_CACHE, clearOfflineIdentity, clearOfflineRosterCache, readOfflineIdentity, saveOfflineIdentity } from './offlineAttendance.js';

const Dashboard = lazy(() => import('./components/Dashboard.jsx'));
const Cadets = lazy(() => import('./components/Cadets.jsx'));
const Platoons = lazy(() => import('./components/Platoons.jsx'));
const Schedules = lazy(() => import('./components/Schedules.jsx'));
const Scanner = lazy(() => import('./components/Scanner.jsx'));
const Records = lazy(() => import('./components/Records.jsx'));
const CadetPortal = lazy(() => import('./components/CadetPortal.jsx'));
const AccountSecurity = lazy(() => import('./components/AccountSecurity.jsx'));
const Announcements = lazy(() => import('./components/Announcements.jsx'));
const CorrectionRequests = lazy(() => import('./components/CorrectionRequests.jsx'));
const Reports = lazy(() => import('./components/Reports.jsx'));
const SystemTools = lazy(() => import('./components/SystemTools.jsx'));
const AttendanceOfficers = lazy(() => import('./components/AttendanceOfficers.jsx'));
const EarlyDepartureRequests = lazy(() => import('./components/EarlyDepartureRequests.jsx'));

const logoUrl = `${import.meta.env.BASE_URL}adssu-rotc-logo.webp`;

const adminNav = [
  { label: 'Operations', items: [
    { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
    { id: 'scan', label: 'QR attendance', icon: 'scan' },
    { id: 'records', label: 'Attendance records', icon: 'clipboard' },
    { id: 'early-departure', label: 'Early departure', icon: 'clock' },
  ] },
  { label: 'Unit', items: [
    { id: 'cadets', label: 'Cadets', icon: 'users' },
    { id: 'officers', label: 'Attendance officers', icon: 'shield' },
    { id: 'platoons', label: 'Platoons', icon: 'layers' },
    { id: 'schedules', label: 'Training sessions', icon: 'calendar' },
  ] },
  { label: 'Communication', items: [
    { id: 'announcements', label: 'Announcements', icon: 'mail' },
    { id: 'corrections', label: 'Correction requests', icon: 'flag' },
  ] },
  { label: 'Insights', items: [
    { id: 'reports', label: 'Reports', icon: 'chart' },
  ] },
  { label: 'Settings', items: [
    { id: 'system', label: 'System administration', icon: 'database' },
    { id: 'account', label: 'Account security', icon: 'shield' },
  ] },
];
const officerNav = [
  { label: 'Attendance duty', items: [
    { id: 'scan', label: 'QR attendance', icon: 'scan' },
    { id: 'early-departure', label: 'Early departure requests', icon: 'clock' },
  ] },
  { label: 'Account', items: [
    { id: 'account', label: 'Account security', icon: 'shield' },
  ] },
];
const cadetNav = [
  { label: 'My records', items: [
    { id: 'profile', label: 'My profile and QR', icon: 'user' },
    { id: 'schedule', label: 'Training schedule', icon: 'calendar' },
    { id: 'attendance', label: 'My attendance', icon: 'activity' },
    { id: 'early-departure', label: 'Early departure', icon: 'clock' },
    { id: 'announcements', label: 'Announcements', icon: 'mail' },
    { id: 'corrections', label: 'Correction requests', icon: 'flag' },
  ] },
  { label: 'Account', items: [
    { id: 'account', label: 'Account security', icon: 'shield' },
  ] },
];

function readSavedTheme() {
  try {
    return window.localStorage.getItem('adssu-rotc-theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export default function App() {
  const [theme, setTheme] = useState(readSavedTheme);
  const [user, setUser] = useState(undefined); // undefined = still checking
  const [view, setView] = useState('dashboard');
  const [notice, setNotice] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggleRef = useRef(null);
  const sidebarRef = useRef(null);
  const [db, setDb] = useState({ checking: true, ok: false, message: '' });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('adssu-rotc-theme', theme);
    } catch {
      // Theme remains active for this session when browser storage is unavailable.
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => current === 'light' ? 'dark' : 'light');
  }, []);

  useEffect(() => {
    if (user && !user.offline_local && user.role==='attendance_officer' && user.platoon_id) saveOfflineIdentity(user).catch(() => {});
  }, [user]);

  const notify = useCallback((type, text) => setNotice({ type, text }), []);

  useEffect(() => {
    if (!user || user.offline_local) return undefined;
    const heartbeat=()=>{if(document.visibilityState==='visible')api('auth.php?action=activity').catch(()=>{});};
    const onVisibility=()=>{if(document.visibilityState==='visible')heartbeat();};
    heartbeat();
    const timer=window.setInterval(heartbeat,60_000);
    document.addEventListener('visibilitychange',onVisibility);
    return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',onVisibility);};
  },[user?.user_id,user?.offline_local]);

  const checkDb = useCallback(async () => {
    setDb({ checking: true, ok: false, message: '' });
    try {
      await api('auth.php?action=health');
      setDb({ checking: false, ok: true, message: 'Database connected' });
    } catch (e) {
      setDb({ checking: false, ok: false, message: e.message });
    }
  }, []);

  useEffect(() => {
    checkDb();
    api('auth.php?action=me').then(async (r) => {
      setUser(r.user);
      if (r.user) {
        await saveOfflineIdentity(r.user).catch(() => {});
        setView(r.user.must_change_password ? 'account' : r.user.role === 'admin' ? 'dashboard' : r.user.role === 'attendance_officer' ? 'scan' : 'profile');
      }
    }).catch(async (error) => {
      // A server-side authentication rejection must never fall back to cached
      // identity. Keep pending attendance records, but require a fresh login.
      if ([401, 403].includes(Number(error?.status))) {
        const previousOfflineUser=await readOfflineIdentity().catch(()=>null);
        if(previousOfflineUser?.user_id)await clearOfflineRosterCache(previousOfflineUser.user_id).catch(()=>{});
        await clearOfflineIdentity().catch(() => {});
        if('caches' in window)await caches.delete(OFFLINE_PHOTO_CACHE).catch(()=>{});
        setUser(null);
        return;
      }
      // Restore the last verified officer only when the app cannot reach the
      // server, not when the server has explicitly rejected the account.
      const canUseOfflineIdentity = !error?.status || [502, 503, 504].includes(Number(error.status));
      const cached = canUseOfflineIdentity ? await readOfflineIdentity().catch(() => null) : null;
      if (cached) {
        setUser({ ...cached, role: 'attendance_officer', offline_local: true, must_change_password: false });
        setView('scan');
      } else setUser(null);
    });
  }, [checkDb]);

  useEffect(() => {
    if (notice?.type === 'success') {
      const timer = setTimeout(() => setNotice(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [notice]);

  useEffect(() => {
    if (!menuOpen) return undefined;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () => Array.from(sidebarRef.current?.querySelectorAll(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    ) || []).filter((element) => element.getClientRects().length > 0);

    const first = sidebarRef.current?.querySelector('.nav-item') || focusable()[0];
    first?.focus();

    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === firstItem || !sidebarRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && (document.activeElement === lastItem || !sidebarRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        firstItem.focus();
      }
    };

    const closeOnDesktop = () => {
      if (window.matchMedia('(min-width: 1024px)').matches) setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', closeOnDesktop);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', closeOnDesktop);
      document.body.style.overflow = previousOverflow;
      const toggle = menuToggleRef.current;
      if (toggle?.getClientRects().length) toggle.focus();
      else document.querySelector('#main-content h1')?.focus?.();
    };
  }, [menuOpen]);

  const handleError = useCallback((error) => {
    if (error.status === 401) {
      setUser(null);
      return;
    }
    notify('error', error.message);
  }, [notify]);

  function onLogin(nextUser) {
    setUser(nextUser);
    setView(nextUser.must_change_password ? 'account' : nextUser.role === 'admin' ? 'dashboard' : nextUser.role === 'attendance_officer' ? 'scan' : 'profile');
    setNotice(null);
  }

  async function logout() {
    if (!user?.offline_local) await api('auth.php?action=logout', 'POST').catch(() => {});
    await clearOfflineIdentity().catch(() => {});
    await clearOfflineRosterCache(user?.user_id).catch(() => {});
    if ('caches' in window) await caches.delete(OFFLINE_PHOTO_CACHE).catch(() => {});
    setMenuOpen(false);
    setUser(null);
    setNotice(null);
  }

  if (user === undefined) {
    return (
      <div className="loading-page" role="status">
        <img src={logoUrl} alt="" />
        <p>Loading the attendance system</p>
      </div>
    );
  }

  if (!user) {
    const dbHelp = /Database error|SQLSTATE|Unknown database|Access denied/i.test(db.message)
      ? 'Start MySQL and verify that the existing adssu_rotc_v3 database is configured. Do not import a fresh-install SQL file over existing attendance records.'
      : '';
    return (
      <Login
        onLogin={onLogin}
        theme={theme}
        onToggleTheme={toggleTheme}
        dbError={!db.ok && !db.checking ? `${db.message} ${dbHelp}`.trim() : ''}
      />
    );
  }

  const groups = user.must_change_password ? [] : user.role === 'admin' ? adminNav : user.role === 'attendance_officer' ? officerNav : cadetNav;
  const visibleGroups = user.offline_local ? officerNav.slice(0, 1) : groups;
  const mobileItems = user.must_change_password ? [] : user.role === 'admin'
    ? [{ id: 'dashboard', label: 'Home', icon: 'dashboard' }, { id: 'scan', label: 'Scan', icon: 'scan' }, { id: 'cadets', label: 'Cadets', icon: 'users' }, { id: 'records', label: 'Records', icon: 'clipboard' }]
    : user.role === 'attendance_officer'
      ? (user.offline_local ? [{ id: 'scan', label: 'Scan', icon: 'scan' }] : [{ id: 'scan', label: 'Scan', icon: 'scan' }, { id: 'account', label: 'Account', icon: 'shield' }])
      : [{ id: 'profile', label: 'Profile', icon: 'user' }, { id: 'schedule', label: 'Schedule', icon: 'calendar' }, { id: 'attendance', label: 'Attendance', icon: 'activity' }, { id: 'announcements', label: 'Updates', icon: 'mail' }];
  const props = { notify, handleError, goto: setView };
  const passwordChanged = () => {
    setUser((current) => current ? { ...current, must_change_password: false } : current);
    setView(user.role === 'admin' ? 'dashboard' : user.role === 'attendance_officer' ? 'scan' : 'profile');
  };

  let order = 0;
  const go = (id) => { setView(id); setNotice(null); setMenuOpen(false); };

  return (
    <div className={user.role === 'cadet' ? 'shell tac is-cadet' : user.role === 'attendance_officer' ? 'shell tac is-officer' : 'shell tac is-admin'}>
      <header className="mobilebar">
        <div className="brand">
          <img src={logoUrl} alt="" />
          <div>
            <p className="brand-name">ADSSU ROTC</p>
            <p className="brand-sub">Attendance system</p>
          </div>
        </div>
        <div
          className={`mobile-db-state ${user.offline_local ? 'is-local' : db.checking ? 'is-checking' : db.ok ? 'is-online' : 'is-offline'}`}
          role="status"
          aria-live="polite"
          title={db.message || 'Connection status'}
        >
          <span className="mobile-db-dot" aria-hidden="true" />
          <span>{user.offline_local ? 'Offline access' : db.checking ? 'Checking' : db.ok ? 'Connected' : 'Offline'}</span>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          data-menu-toggle
          ref={menuToggleRef}
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={menuOpen}
          aria-controls="app-sidebar"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <Icon name={menuOpen ? 'close' : 'menu'} size={18} />
          <span>{menuOpen ? 'Close' : 'Menu'}</span>
        </button>
      </header>
      <div className={`scrim ${menuOpen ? 'is-open' : ''}`} onClick={() => setMenuOpen(false)} aria-hidden="true" />

      <aside id="app-sidebar" ref={sidebarRef} className={`sidebar ${menuOpen ? 'is-open' : ''}`}>
        <div className="brand">
          <img src={logoUrl} alt="ADSSU ROTC Unit seal" />
          <div>
            <p className="brand-name">ADSSU ROTC</p>
            <p className="brand-sub">Attendance system</p>
          </div>
          <button type="button" className="btn btn-quiet icon-btn sidebar-close" onClick={() => setMenuOpen(false)} aria-label="Close menu">
            <Icon name="close" size={18} />
          </button>
        </div>

        <nav className="nav" aria-label="Main navigation">
          {visibleGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <p className="nav-label" style={{ '--i': order++ }}>{group.label}</p>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="nav-item"
                  style={{ '--i': order++ }}
                  aria-current={view === item.id ? 'page' : undefined}
                  onClick={() => go(item.id)}
                >
                  <Icon name={item.icon} size={18} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="who">
            <p className="who-name">{user.name}</p>
            <p className="who-role">{user.role === 'admin' ? 'Admin / S1 Personnel' : user.role === 'attendance_officer' ? `Attendance Officer · ${user.platoon_name || 'Pending platoon assignment'}` : 'Cadet account'}</p>
          </div>
          <p className={`db-state ${db.ok ? 'is-online' : 'is-offline'}`} title={db.message}>
            <span className="db-dot" aria-hidden="true" />
            {user.offline_local ? 'Offline scan access' : db.checking ? 'Checking database' : db.ok ? 'Database connected' : 'Database offline'}
          </p>
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
          <button type="button" className="btn btn-quiet" onClick={logout}>
            <Icon name="logout" size={18} />
            <span>Log out</span>
          </button>
        </div>
      </aside>

      <main className="main" id="main-content" tabIndex="-1">
        <Suspense fallback={<div className="page-loading" role="status"><span className="loading-spinner" aria-hidden="true" /><span>Loading workspace…</span></div>}>
        <div className="page" key={view}>
          {user.must_change_password && (
            <div className="notice notice-warning password-reminder" role="status">
              <Icon name="lock" size={19} />
              <div><strong>Temporary password reminder</strong><p>Your account has a temporary password. Change it before using the rest of the system.</p></div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => go('account')}>Update password</button>
            </div>
          )}
          {notice && (
            <Notice type={notice.type} onDismiss={() => setNotice(null)}>{notice.text}</Notice>
          )}
          {view === 'account' ? (
            <AccountSecurity user={user} notify={notify} handleError={handleError} onPasswordChanged={passwordChanged} />
          ) : user.role === 'admin' || user.role === 'attendance_officer' ? (
            <>
              {view === 'dashboard' && user.role === 'admin' && <Dashboard {...props} />}
              {user.role==='attendance_officer'&&(!user.platoon_id||user.platoon_is_active===false)&&!user.must_change_password ? <section className='panel pending-platoon-panel' role='status'><div className='panel-body'><div className='scan-verification-icon'><Icon name='shield' size={24}/></div><h2>Pending or inactive platoon assignment</h2><p>Your Attendance Officer account has no active platoon assignment. QR attendance, rosters, photo access, and synchronization remain unavailable until Admin / S1 assigns or reactivates your platoon.</p><p className='field-help'>Your account is signed in, but no unrestricted platoon access is permitted.</p></div></section> : <>{view === 'scan' && <Scanner {...props} canManageCadets={user.role === 'admin'} attendanceOfficer={user.role === 'attendance_officer'} platoonName={user.platoon_name} offlineOfficerId={user.user_id} />}</>}
              {view === 'records' && user.role === 'admin' && <Records {...props} />}
              {view === 'cadets' && user.role === 'admin' && <Cadets {...props} />}
              {view === 'officers' && user.role === 'admin' && <AttendanceOfficers {...props} />}
              {view === 'platoons' && user.role === 'admin' && <Platoons {...props} />}
              {view === 'schedules' && user.role === 'admin' && <Schedules {...props} />}
              {view === 'announcements' && user.role === 'admin' && <Announcements {...props} />}
              {view === 'corrections' && user.role === 'admin' && <CorrectionRequests {...props} role="admin" />}
              {view === 'early-departure' && (user.role === 'admin' || user.role === 'attendance_officer') && <EarlyDepartureRequests {...props} role={user.role} />}
              {view === 'reports' && user.role === 'admin' && <Reports {...props} />}
              {view === 'system' && user.role === 'admin' && <SystemTools {...props} />}
              {user.role === 'attendance_officer' && user.platoon_id && user.platoon_is_active!==false && !['scan','account','early-departure'].includes(view) && <Scanner {...props} attendanceOfficer platoonName={user.platoon_name} offlineOfficerId={user.user_id} />}
            </>
          ) : (
            <CadetPortal view={view} {...props} />
          )}
        </div>
        </Suspense>
      </main>
      {mobileItems.length > 0 && (
        <nav className={`mobile-dock ${menuOpen ? 'is-hidden' : ''}`} aria-label="Quick navigation" style={{ '--mobile-nav-count': mobileItems.length + 1 }}>
          {mobileItems.map((item) => (
            <button key={item.id} type="button" className="mobile-dock-item" aria-current={view === item.id ? 'page' : undefined} onClick={() => go(item.id)}>
              <Icon name={item.icon} size={20} weight={view === item.id ? 'fill' : 'regular'} />
              <span>{item.label}</span>
            </button>
          ))}
          <button type="button" className={`mobile-dock-item ${menuOpen || !mobileItems.some((item) => item.id === view) ? 'is-active' : ''}`} aria-current={!mobileItems.some((item) => item.id === view) ? 'page' : undefined} aria-expanded={menuOpen} aria-controls="app-sidebar" onClick={() => setMenuOpen(true)}>
            <Icon name="menu" size={20} />
            <span>More</span>
          </button>
        </nav>
      )}
    </div>
  );
}

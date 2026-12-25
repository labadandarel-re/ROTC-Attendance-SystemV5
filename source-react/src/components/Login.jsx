import { useEffect, useState } from 'react';
import { api } from '../api.js';
import ThemeToggle from './ThemeToggle.jsx';
import Notice from './Notice.jsx';
import Icon from './Icon.jsx';
import TacticalCard from './TacticalCard.jsx';

const logoUrl = `${import.meta.env.BASE_URL}adssu-rotc-logo.webp`;
const armySealUrl = `${import.meta.env.BASE_URL}ph-army-seal.webp`;
const REMEMBER_KEY = 'adssu-rotc-remembered-username';

function readRememberedUsername() {
  try {
    return window.localStorage.getItem(REMEMBER_KEY) || '';
  } catch {
    return '';
  }
}

export default function Login({ onLogin, theme, onToggleTheme, dbError }) {
  const [form, setForm] = useState({ username: readRememberedUsername(), password: '' });
  const [rememberUsername, setRememberUsername] = useState(Boolean(readRememberedUsername()));
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [activeCount,setActiveCount] = useState({status:'loading',value:null});

  useEffect(()=>{
    let mounted=true;
    const refresh=async()=>{
      if(document.visibilityState!=='visible')return;
      try{
        const result=await api('auth.php?action=active-count');
        const count=Number(result.active_count);
        if(mounted&&Number.isSafeInteger(count)&&count>=0)setActiveCount({status:'ready',value:count});
        else if(mounted)setActiveCount({status:'unavailable',value:null});
      }catch{if(mounted)setActiveCount({status:'unavailable',value:null});}
    };
    const onVisibility=()=>{if(document.visibilityState==='visible')refresh();};
    refresh();
    const timer=window.setInterval(refresh,30_000);
    document.addEventListener('visibilitychange',onVisibility);
    return()=>{mounted=false;window.clearInterval(timer);document.removeEventListener('visibilitychange',onVisibility);};
  },[]);


  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api('auth.php?action=login', 'POST', form);
      try {
        if (rememberUsername && form.username.trim()) {
          window.localStorage.setItem(REMEMBER_KEY, form.username.trim());
        } else {
          window.localStorage.removeItem(REMEMBER_KEY);
        }
      } catch {
        // Remembering the username is optional and never blocks sign in.
      }
      onLogin(res.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }


  return (
    <div className="auth auth-command tac">
      <section className="auth-brand" aria-label="ADSSU ROTC Unit">
        <div className="auth-brand-top">
          <div className="auth-brand-line">
            <span className="auth-brand-dot" aria-hidden="true" />
            <span>UNIT RECORDS AND ATTENDANCE PORTAL</span>
          </div>
          <div className="auth-seals">
            <img className="auth-seal" src={logoUrl} alt="Agusan del Sur State University ROTC Unit seal" />
            <span className="auth-seal-divider" aria-hidden="true" />
            <img className="auth-seal auth-seal-army" src={armySealUrl} alt="Philippine Army seal" />
          </div>
          <p className="auth-institution">Agusan del Sur State University</p>
          <h1>ROTC Unit</h1>
          <p className="auth-location">Bunawan, Agusan del Sur</p>
          <p className="auth-description">
            A centralized workspace for cadet information, training schedules, and verified attendance records.
          </p>
          <div className="auth-unit-tags" aria-label="Unit identification">
            <span>1502ND (ADS) CDC</span>
            <span>15TH (CARAGA) RCDG</span>
            <span>RESCOM, PA</span>
          </div>
        </div>

        <div className="auth-brand-bottom">
          <p className="auth-motto">Honor. Patriotism. Duty.</p>
          <p className="auth-footnote">Reserve Officers’ Training Corps</p>
          <p className="auth-copyright">ADSSU ROTC Unit · Attendance and Cadet Management</p>
        </div>
        <div className="auth-grid-mark" aria-hidden="true" />
      </section>

      <main className="auth-main auth-command-main" id="main-content">
        <ThemeToggle className="auth-theme" theme={theme} onToggle={onToggleTheme} />
        <TacticalCard as="section" className="auth-card-wrap tac-login-card">
          <div className="auth-card-kicker">
            <span className="auth-card-kicker-mark" aria-hidden="true"><Icon name="shield" size={15} /></span>
            <span>SECURE PERSONNEL ACCESS</span>
          </div>
          <form className="auth-form auth-command-form" onSubmit={submit}>
            <div className="auth-heading-block">
              <h2>Sign in to ROTC</h2>
              <p>Admin / S1 personnel, attendance officers, and cadets use their assigned account credentials.</p>
            </div>

            {dbError && <Notice type="error" title="Database connection unavailable">{dbError}</Notice>}
            {error && <Notice type="error" title="Sign in was not completed">{error}</Notice>}

            <div className="field auth-field">
              <label htmlFor="username">Account ID / Username</label>
              <input
                id="username"
                name="username"
                autoFocus
                autoComplete="username"
                autoCapitalize="none"
                spellCheck="false"
                value={form.username}
                onChange={(event) => setForm({ ...form, username: event.target.value })}
                required
                placeholder="Enter your assigned username or ID"
              />
              <p className="field-help">Use the username or ID assigned to your account by Admin / S1 Personnel.</p>
            </div>

            <div className="field auth-field auth-password-field">
              <label htmlFor="password">Password</label>
              <div className="auth-password-wrap">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={form.password}
                  onChange={(event) => setForm({ ...form, password: event.target.value })}
                  onKeyUp={(event) => setCapsLockOn(event.getModifierState('CapsLock'))}
                  onBlur={() => setCapsLockOn(false)}
                  required
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  className="auth-show-password"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {capsLockOn && <p className="tac-badge tac-badge-gold" role="status" aria-live="polite">Caps Lock is on</p>}
            </div>

            <div className="auth-options">
              <label className="auth-remember">
                <input type="checkbox" checked={rememberUsername} onChange={(event) => setRememberUsername(event.target.checked)} />
                <span>Remember my username on this device</span>
              </label>
              <span className="auth-lock-note"><Icon name="shield" size={14} /> Secure session</span>
            </div>

            <button className="btn btn-primary btn-lg btn-block auth-submit" disabled={busy}>
              {busy ? <><span className="auth-spinner" aria-hidden="true" />Signing in…</> : <><Icon name="login" size={18} />Sign in</>}
            </button>

            <p className="auth-help">
              Forgot your password? Contact Admin / S1 Personnel to request an account reset.
            </p>
          </form>
          <p className="auth-security-caption"><Icon name="shield" size={14} /> Authorized use only. Sign in activity may be recorded for account security.</p>
          <p className="auth-active-count" aria-live="polite">{activeCount.status==='loading'?'Checking active accounts…':activeCount.status==='unavailable'?'Active accounts: Unavailable':`${activeCount.value} active in the last 5 minutes`}</p>
        </TacticalCard>
      </main>
    </div>
  );
}

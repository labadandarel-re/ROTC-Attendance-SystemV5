import { useState } from 'react';
import { api } from '../api.js';
import PageHead from './PageHead.jsx';
import Notice from './Notice.jsx';

export default function AccountSecurity({ user, notify, handleError, onPasswordChanged }) {
  const [form, setForm] = useState({ current_password: '', new_password: '', confirm_password: '' });
  const [showPasswords, setShowPasswords] = useState(false);
  const [saving, setSaving] = useState(false);

  function change(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const result = await api('auth.php?action=change-password', 'POST', form);
      setForm({ current_password: '', new_password: '', confirm_password: '' });
      notify('success', result.message || 'Your password was changed.');
      onPasswordChanged?.();
    } catch (error) {
      handleError(error);
    } finally {
      setSaving(false);
    }
  }

  const forced = Boolean(user?.must_change_password);
  const inputType = showPasswords ? 'text' : 'password';
  const mismatch = form.confirm_password && form.new_password !== form.confirm_password;

  return (
    <div className="stack tac-view tac-account-security">
      <PageHead title={forced ? 'Set a new password' : 'Change password'}>
        {forced
          ? 'Your account has a temporary password. Replace it with a private password before using other system features.'
          : `Update the password for ${user?.username || 'your account'}. You need your current password to do this.`}
      </PageHead>
      <section className="panel" style={{ maxWidth: 520 }}>
        <form className="panel-body" onSubmit={submit}>
          {forced && <Notice type="warn" className="in-panel" title="Password update recommended">For your security, do not share your temporary password.</Notice>}
          <div className="field" style={{ marginTop: forced ? 16 : 0 }}>
            <label htmlFor="account-current-password">Current password</label>
            <input id="account-current-password" name="current_password" type={inputType} autoComplete="current-password" value={form.current_password} onChange={change} required />
          </div>
          <div className="field">
            <label htmlFor="account-new-password">New password</label>
            <input id="account-new-password" name="new_password" type={inputType} autoComplete="new-password" value={form.new_password} onChange={change} minLength={8} maxLength={72} required aria-describedby="pw-help" />
            <p className="field-help" id="pw-help">Use 8 to 72 characters. Do not reuse your username or the default password.</p>
          </div>
          <div className="field">
            <label htmlFor="account-confirm-password">Confirm new password</label>
            <input id="account-confirm-password" name="confirm_password" type={inputType} autoComplete="new-password" value={form.confirm_password} onChange={change} minLength={8} maxLength={72} required aria-invalid={mismatch ? 'true' : undefined} aria-describedby={mismatch ? 'pw-mismatch' : undefined} />
            {mismatch && <p className="field-help" id="pw-mismatch" style={{ color: 'var(--absent)' }}>The two passwords do not match yet.</p>}
          </div>
          <label className="check-row"><input type="checkbox" checked={showPasswords} onChange={(event) => setShowPasswords(event.target.checked)} /> Show passwords</label>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Updating password' : 'Save new password'}</button>
        </form>
      </section>
    </div>
  );
}

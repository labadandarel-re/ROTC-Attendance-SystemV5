import { useCallback, useEffect, useState } from 'react';
import { api, downloadApiFile, formatDateTime } from '../api.js';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';
import ActionDialog from './ActionDialog.jsx';

export default function SystemTools({ notify, handleError }) {
  const [audit, setAudit] = useState([]);
  const [backups, setBackups] = useState([]);
  const [tab, setTab] = useState('audit');
  const [loading, setLoading] = useState(false);
  const [actionDialog, setActionDialog] = useState(null);
  const load = useCallback(async () => {
    try { const [a, b] = await Promise.all([api('system.php?action=audit'), api('system.php?action=backups')]); setAudit(a.data || []); setBackups(b.data || []); }
    catch (error) { handleError(error); }
  }, [handleError]);
  useEffect(() => { load(); }, [load]);
  function backup() {
    setActionDialog({ type: 'confirm', tone: 'danger', title: 'Download database backup',
      message: 'Download a complete SQL backup? It contains cadet records and password hashes. Store the file securely and do not share it publicly.',
      confirmLabel: 'Download secure backup',
      onConfirm: async () => {
        setLoading(true);
        try { await downloadApiFile('system.php?action=backup', 'ADSSU-ROTC-full-backup.sql'); notify('success', 'Database backup downloaded. Store it in a secure location.'); await load(); }
        catch (error) { handleError(error); } finally { setLoading(false); }
      },
    });
  }
  return <div className="stack tac-view tac-system-tools">
    <PageHead title="System administration" actions={<button className="btn btn-primary" onClick={backup} disabled={loading}><Icon name="download" size={17}/>{loading ? 'Preparing backup…' : 'Download SQL backup'}</button>}>Review recent administrator activity and create a protected database export.</PageHead>
    <section className="notice notice-warn"><Icon name="warning" size={18}/><div><strong>Protect every backup.</strong><p>SQL exports contain personal cadet records and password hashes. Save them outside the public web folder. Restore through phpMyAdmin only after making another backup; never upload an untrusted SQL file.</p></div></section>
    <div className="segmented" role="tablist" aria-label="System history"><button role="tab" aria-selected={tab === 'audit'} className={tab === 'audit' ? 'is-active' : ''} onClick={() => setTab('audit')}>Activity history</button><button role="tab" aria-selected={tab === 'backups'} className={tab === 'backups' ? 'is-active' : ''} onClick={() => setTab('backups')}>Backup history</button></div>
    <section className="panel">
      {tab === 'audit' ? <><div className="panel-head"><h2 className="title-3">Administrator activity</h2><span className="caption-5 muted">Latest 500 entries</span></div>{audit.length === 0 ? <Empty title="No activity recorded yet">Administrative actions will appear here.</Empty> : <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>When</th><th>Account</th><th>Action</th><th>Record</th><th>Details</th></tr></thead><tbody>{audit.map((a) => <tr key={a.audit_id}><td data-label="When" className="mono-cell">{formatDateTime(a.created_at)}</td><td data-label="Account">{a.username || 'System'}</td><td data-label="Action">{a.action_label || a.action}</td><td data-label="Record">{a.entity_type || '—'} {a.entity_id || ''}</td><td data-label="Details">{a.details_summary || '—'}</td></tr>)}</tbody></table></div>}</> : <><div className="panel-head"><h2 className="title-3">Database backups</h2><span className="caption-5 muted">Private SQL backups on this PC</span></div>{backups.length === 0 ? <Empty title="No backups recorded">Create a database backup to start the history.</Empty> : <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Created</th><th>Account</th><th>Type</th><th>Filename</th></tr></thead><tbody>{backups.map((b) => <tr key={b.backup_id}><td data-label="Created">{formatDateTime(b.created_at)}</td><td data-label="Account">{b.username || '—'}</td><td data-label="Type">{b.backup_type}</td><td data-label="Filename" className="mono-cell">{b.file_name}</td></tr>)}</tbody></table></div>}</>}
    </section>
    <ActionDialog dialog={actionDialog} onClose={() => setActionDialog(null)} />
  </div>;
}

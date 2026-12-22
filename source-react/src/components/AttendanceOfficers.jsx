import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';
import ActionDialog from './ActionDialog.jsx';

const initial = { display_name: '', officer_id: '', station_name: '' };

export default function AttendanceOfficers({ notify, handleError }) {
  const [rows, setRows] = useState([]);
  const [stations, setStations] = useState([]);
  const [newStation, setNewStation] = useState('');
  const [form, setForm] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionDialog, setActionDialog] = useState(null);
  const load = useCallback(() => Promise.all([api('officers.php'), api('officers.php?action=stations')]).then(([officers, stationResult]) => { setRows(officers.data || []); setStations(stationResult.data || []); }).catch(handleError), [handleError]);
  useEffect(() => { load(); }, [load]);


  async function createStation() {
    const name = newStation.trim();
    if (!name) return;
    try {
      const result = await api('officers.php?action=create-station', 'POST', { name });
      setForm((current) => ({ ...current, station_name: result.station.name }));
      setNewStation('');
      notify('success', result.message);
      await load();
    } catch (error) { handleError(error); }
  }
  async function create(event) {
    event.preventDefault(); setBusy(true);
    try {
      const r = await api('officers.php?action=create', 'POST', form);
      notify('success', r.message); setActionDialog({ type: 'info', title: 'Attendance Officer account created', message: 'Share these credentials privately. The officer must change the temporary password after signing in.', details: `Officer ID / Username: ${r.username}\nTemporary password: ${r.temporary_password}` }); setForm(initial); setOpen(false); await load();
    } catch (error) { handleError(error); } finally { setBusy(false); }
  }
  function toggle(row) {
    const active = !Number(row.is_active);
    setActionDialog({ type: 'confirm', tone: active ? 'default' : 'danger',
      title: active ? 'Activate officer account' : 'Deactivate officer account',
      message: `${active ? 'Activate' : 'Deactivate'} ${row.display_name || row.username}?`,
      confirmLabel: active ? 'Activate account' : 'Deactivate account',
      onConfirm: async () => {
        try { const r = await api('officers.php?action=status', 'POST', { user_id: row.user_id, is_active: active }); notify('success', r.message); await load(); }
        catch (error) { handleError(error); }
      },
    });
  }
  function resetPassword(row) {
    setActionDialog({ type: 'confirm', tone: 'danger', title: 'Generate temporary password',
      message: `Generate a new random temporary password for ${row.display_name || row.username}? The officer's current password will stop working, and the officer must change the temporary password at next sign-in.`,
      confirmLabel: 'Generate password',
      onConfirm: async () => {
        try {
          const r = await api('officers.php?action=reset-password', 'POST', { user_id: row.user_id });
          notify('success', r.message);
          setActionDialog({ type: 'info', title: 'Temporary officer credentials', message: 'Share privately. The officer must change this password after signing in.', details: `Username: ${r.username}\nTemporary password: ${r.temporary_password}` });
        } catch (error) { handleError(error); }
      },
    });
  }

  return <div className="stack tac-view tac-officers-view">
    <PageHead title="Attendance officers" actions={<button className="btn btn-primary" type="button" onClick={() => setOpen((v) => !v)}><Icon name="plus" size={17}/>{open ? 'Close form' : 'Add officer'}</button>}>Create and manage limited-access accounts for personnel assigned to QR attendance stations.</PageHead>
    {open && <section className="panel"><div className="panel-head"><h2 className="title-3">Create attendance officer account</h2></div><form className="panel-body stack" onSubmit={create}>
      <div className="grid-2">
        <div className="field"><label htmlFor="officer-name">Officer full name</label><input id="officer-name" value={form.display_name} maxLength={120} required onChange={(e) => setForm({...form,display_name:e.target.value})}/></div>
        <div className="field"><label htmlFor="officer-station">Assigned station</label><select id="officer-station" value={form.station_name} required onChange={(e) => setForm({...form,station_name:e.target.value})}><option value="">Select a station</option>{stations.filter((station) => Number(station.is_active)).map((station) => <option key={station.id} value={station.name}>{station.name}</option>)}</select><div className="row-actions" style={{ marginTop: 8 }}><input aria-label="New station name" value={newStation} maxLength={100} placeholder="New station name" onChange={(e) => setNewStation(e.target.value)} /><button className="btn btn-secondary btn-sm" type="button" onClick={createStation} disabled={!newStation.trim()}>Add station</button></div></div>
        <div className="field"><label htmlFor="officer-id">Officer ID / Username</label><input id="officer-id" value={form.officer_id} minLength={3} maxLength={40} required autoCapitalize="none" onChange={(e) => setForm({...form,officer_id:e.target.value})}/><p className="field-help">The Officer ID is the username. A random temporary password is generated and shown once after creation.</p></div>
      </div>
      <div className="notice notice-info"><Icon name="shield" size={17}/><span>This account can scan any registered cadet and record attendance. It cannot manage cadets, users, schedules, reports, or attendance corrections.</span></div>
      <div className="row-actions"><button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create officer account'}</button><button className="btn btn-secondary" type="button" onClick={() => {setForm(initial);setOpen(false);}}>Cancel</button></div>
    </form></section>}
    <section className="panel"><div className="panel-head"><div><h2 className="title-3">Officer accounts</h2><p className="caption-5">The Officer ID is the username. Temporary passwords are random, shown once, and must be changed at next sign-in.</p></div><button className="btn btn-secondary btn-sm" onClick={load}><Icon name="refresh" size={16}/>Refresh</button></div>
      <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Officer</th><th>Officer ID / Username</th><th>Assigned station</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {rows.length === 0 ? <tr><td colSpan="5"><Empty title="No attendance officers yet">Add an officer account to authorize QR attendance scanning.</Empty></td></tr> : rows.map((row) => <tr key={row.user_id}><td data-label="Officer" className="title-4">{row.display_name || 'Unnamed officer'}</td><td data-label="Username" className="mono-cell">{row.username}</td><td data-label="Station">{row.station_name || 'Not assigned'}</td><td data-label="Status">{Number(row.is_active) ? <span className="tag tag-present">Active</span> : <span className="tag">Inactive</span>}</td><td data-label="Actions"><div className="row-actions"><button className="btn btn-secondary btn-sm" onClick={() => resetPassword(row)}>Generate temporary password</button><button className={`btn btn-sm ${Number(row.is_active) ? 'btn-danger' : 'btn-primary'}`} onClick={() => toggle(row)}>{Number(row.is_active) ? 'Deactivate' : 'Activate'}</button></div></td></tr>)}
      </tbody></table></div>
    </section>
    <ActionDialog dialog={actionDialog} onClose={() => setActionDialog(null)} />
  </div>;
}

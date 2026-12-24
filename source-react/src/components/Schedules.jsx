import { useCallback, useEffect, useState } from 'react';
import { api, formatDate, formatTime } from '../api.js';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';
import SearchBox from './SearchBox.jsx';
import ActionDialog from './ActionDialog.jsx';

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const blank = { activity_name: '', activity_type: 'Regular ROTC Training', training_date: today, start_time: '06:00', end_time: '09:00', attendance_open_time: '05:30', attendance_close_time: '09:00', grace_minutes: 15, location: '', platoon_ids: [] };
const sessionStatus = (value) => <span className={`tag tag-${String(value || 'scheduled').toLowerCase()}`}>{value || 'Scheduled'}</span>;

export default function Schedules({ notify, handleError, goto }) {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [platoons, setPlatoons] = useState([]);
  const [form, setForm] = useState(blank);
  const [panelOpen, setPanelOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const [includeHistory, setIncludeHistory] = useState(false);
  const [actionDialog, setActionDialog] = useState(null);

  const load = useCallback(() => api(`schedules.php?q=${encodeURIComponent(q.trim())}`).then((r) => { setRows(r.data || []); setLoaded(true); }).catch(handleError), [q, handleError]);
  useEffect(() => { api('platoons.php').then((r) => setPlatoons(r.data || [])).catch(handleError); }, [handleError]);
  useEffect(() => { const t = setTimeout(load, 220); return () => clearTimeout(t); }, [load]);

  const change = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.name === 'grace_minutes' ? Number(e.target.value) : e.target.value }));
  const togglePlatoon = (id) => setForm((f) => ({ ...f, platoon_ids: f.platoon_ids.includes(id) ? f.platoon_ids.filter((x) => x !== id) : [...f.platoon_ids, id] }));
  const reset = () => { setEditingId(null); setForm({ ...blank, training_date: today }); setPanelOpen(false); };
  const openAdd = () => { setEditingId(null); setForm({ ...blank, training_date: today }); setPanelOpen(true); };

  function startEdit(s) {
    setEditingId(s.schedule_id);
    setForm({
      activity_name: s.activity_name, activity_type: s.activity_type || 'Regular ROTC Training', training_date: String(s.training_date).slice(0, 10),
      start_time: String(s.start_time).slice(0, 5), end_time: String(s.end_time).slice(0, 5),
      attendance_open_time: String(s.attendance_open_time || s.start_time).slice(0, 5), attendance_close_time: String(s.attendance_close_time || s.end_time).slice(0, 5),
      grace_minutes: Number(s.grace_minutes ?? 15), location: s.location || '', platoon_ids: (s.platoon_ids || []).map(Number),
    });
    setPanelOpen(true);
  }

  async function submit(e) {
    e.preventDefault(); setSaving(true);
    try {
      const res = await api(editingId ? `schedules.php?id=${editingId}` : 'schedules.php', editingId ? 'PUT' : 'POST', form);
      notify('success', res.message); reset(); await load();
    } catch (err) { handleError(err); } finally { setSaving(false); }
  }

  function action(session, name) {
    const messages = { open: `Open attendance for “${session.activity_name}”? Cadets on the saved roster will become eligible for QR check-in.`, close: `Close “${session.activity_name}”? Every rostered cadet without a record will be finalized as Absent.`, cancel: `Cancel “${session.activity_name}”? Existing attendance history will be preserved.` };
    setActionDialog({ type: 'confirm', tone: name === 'cancel' || name === 'close' ? 'danger' : 'default',
      title: name === 'open' ? 'Open attendance session' : name === 'close' ? 'Close attendance session' : 'Cancel training session',
      message: messages[name], confirmLabel: name === 'open' ? 'Open session' : name === 'close' ? 'Close session' : 'Cancel session',
      onConfirm: async () => {
        try { const result = await api(`schedules.php?action=${name}&id=${session.schedule_id}`, 'POST', {}); notify('success', result.message); await load(); }
        catch (error) { handleError(error); }
      },
    });
  }

  const activeRows = rows.filter((s) => includeHistory || !['Closed','Cancelled'].includes(s.session_status));
  return <div className="stack tac-view tac-schedules-view">
    <PageHead title="Training sessions" actions={!panelOpen && <button type="button" className="btn btn-primary" onClick={openAdd}><Icon name="plus" size={18}/>Create training session</button>}>
      Create each ROTC activity as a separate session. Configure the attendance window, grace period, and eligible platoons. A closed session finalizes missing roster records as Absent.
    </PageHead>
    <section className="panel">
      <div className="toolbar"><SearchBox value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search activity or location"/><label className="check-inline"><input type="checkbox" checked={includeHistory} onChange={(e) => setIncludeHistory(e.target.checked)}/>Show completed and cancelled</label></div>
      <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Date and activity</th><th>Audience</th><th>Roster</th><th>Session</th><th>Actions</th></tr></thead><tbody>
        {loaded && activeRows.length === 0 && <tr><td colSpan="5"><Empty title="No training sessions found" action={<button className="btn btn-primary btn-sm" onClick={openAdd}><Icon name="plus" size={16}/>Create a session</button>}>Create a training session to establish its roster and attendance rules.</Empty></td></tr>}
        {activeRows.map((s) => <tr key={s.schedule_id}>
          <td data-label="Date and activity" data-card-wide><span className="primary">{s.activity_name}</span><span className="secondary">{formatDate(s.training_date)} · {formatTime(s.start_time)}–{formatTime(s.end_time)}</span><span className="secondary">{s.activity_type} · {s.location || 'Location not set'}</span></td>
          <td data-label="Audience">{s.platoon_label || 'All active cadets'}</td>
          <td data-label="Roster" className="mono-cell">{s.roster_count || 0}</td>
          <td data-label="Status">{sessionStatus(s.session_status)}</td>
          <td data-label="Actions" data-card-wide><div className="row-actions">
            {s.session_status === 'Scheduled' && <><button className="btn btn-quiet btn-sm" onClick={() => startEdit(s)}>Edit</button><button className="btn btn-primary btn-sm" onClick={() => action(s, 'open')}>Open attendance</button><button className="btn btn-danger btn-sm" onClick={() => action(s, 'cancel')}>Cancel</button></>}
            {s.session_status === 'Open' && <><button className="btn btn-quiet btn-sm" onClick={() => startEdit(s)}>Edit</button><button className="btn btn-primary btn-sm" onClick={() => goto('scan')}>Open scanner</button><button className="btn btn-secondary btn-sm" onClick={() => action(s, 'close')}>Close session</button></>}
            {s.session_status === 'Closed' && <><button className="btn btn-primary btn-sm" onClick={() => action(s, 'open')}>Reopen session</button><button className="btn btn-secondary btn-sm" onClick={() => goto('records')}>View records</button></>}
            {s.session_status === 'Cancelled' && <span className="muted caption-5">No attendance can be recorded</span>}
          </div></td>
        </tr>)}
      </tbody></table></div>
    </section>
    {panelOpen && <section className="panel"><div className="panel-head"><div><h2 className="title-3">{editingId ? 'Edit training session' : 'New training session'}</h2><p className="caption-5">The selected audience is saved explicitly. Scheduled sessions and open sessions with no attendance activity can be edited. Once a scan or attendance record exists, session settings are locked.</p></div><button className="btn btn-quiet icon-btn" onClick={reset} aria-label="Close form"><Icon name="close"/></button></div>
      <form className="panel-body" onSubmit={submit}>
        <div className="field-row"><div className="field"><label htmlFor="session-name">Activity name</label><input id="session-name" name="activity_name" value={form.activity_name} maxLength={100} onChange={change} required placeholder="Regular ROTC Training"/></div><div className="field"><label htmlFor="session-type">Activity type</label><select id="session-type" name="activity_type" value={form.activity_type} onChange={change}>{['Regular ROTC Training','Drill and Ceremony','Physical Training','Lecture','Formation','Assessment','Special Activity','Other'].map((v) => <option key={v}>{v}</option>)}</select></div></div>
        <div className="field-row"><div className="field"><label htmlFor="session-date">Training date</label><input id="session-date" type="date" name="training_date" value={form.training_date} onChange={change} required/></div><div className="field"><label htmlFor="session-location">Location</label><input id="session-location" name="location" maxLength={100} value={form.location} onChange={change} placeholder="Training ground / campus"/></div></div>
        <div className="field-row"><div className="field"><label htmlFor="session-start">Start time</label><input id="session-start" type="time" name="start_time" value={form.start_time} onChange={change} required/></div><div className="field"><label htmlFor="session-end">End time</label><input id="session-end" type="time" name="end_time" value={form.end_time} onChange={change} required/></div></div>
        <div className="field-row"><div className="field"><label htmlFor="session-open">Attendance opens</label><input id="session-open" type="time" name="attendance_open_time" value={form.attendance_open_time} onChange={change} required/><p className="field-help">Set this earlier than the activity start if early arrivals must be checked in.</p></div><div className="field"><label htmlFor="session-close">Attendance closes</label><input id="session-close" type="time" name="attendance_close_time" value={form.attendance_close_time} onChange={change} required/><p className="field-help">After this time the session must be closed by Admin.</p></div></div>
        <div className="field"><label htmlFor="session-grace">Late grace period (minutes)</label><input id="session-grace" type="number" name="grace_minutes" min="0" max="120" value={form.grace_minutes} onChange={change} required/><p className="field-help">Cadets who check in after start + grace period are marked Late.</p></div>
        <fieldset className="selection-field"><legend>Eligible platoons</legend><p className="field-help">Select one or more platoons. Leave all unchecked to include every active cadet, including unassigned cadets.</p><div className="selection-grid">{platoons.map((p) => <label className="check-card" key={p.platoon_id}><input type="checkbox" checked={form.platoon_ids.includes(Number(p.platoon_id))} onChange={() => togglePlatoon(Number(p.platoon_id))}/><span>{p.platoon_name}</span><small>{p.cadet_count} active cadets</small></label>)}</div></fieldset>
        <div className="page-actions"><button className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save session' : 'Create session'}</button><button type="button" className="btn btn-secondary" onClick={reset}>Cancel</button></div>
      </form>
    </section>}
    <ActionDialog dialog={actionDialog} onClose={() => setActionDialog(null)} />
  </div>;
}

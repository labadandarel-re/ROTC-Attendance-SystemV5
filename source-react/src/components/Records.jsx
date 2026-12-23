import { useCallback, useEffect, useRef, useState } from 'react';
import { api, downloadApiFile, formatDate, formatDateTime, statuses } from '../api.js';
import PageHead from './PageHead.jsx';
import Icon from './Icon.jsx';
import Status from './Status.jsx';
import ActionDialog from './ActionDialog.jsx';
import Empty from './Empty.jsx';
import Pager from './Pager.jsx';
import SearchBox from './SearchBox.jsx';

export default function Records({ notify, handleError }) {
  const [rows, setRows] = useState([]);
  const [viewMode, setViewMode] = useState('summary');
  const [platoons, setPlatoons] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [f, setF] = useState({ q: '', schedule_id: '', platoon_id: '', status: '', date: '' });
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [actionDialog, setActionDialog] = useState(null);
  const latestRequest = useRef(0);
  const perPage = 10;

  const load = useCallback(() => {
    const params = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => { if (String(v).trim()) params.set(k, String(v).trim()); });
    if (viewMode === 'events') {
      params.delete('status');
      if (f.status) params.set('event_type', f.status);
      params.set('action', 'events');
    }
    const requestId = ++latestRequest.current;
    return api(`attendance.php?${params}`).then((r) => {
      if (requestId !== latestRequest.current) return;
      setRows(Array.isArray(r.data) ? r.data : []);
      setPage(1);
    }).catch((error) => {
      if (requestId === latestRequest.current) handleError(error);
    });
  }, [f, viewMode, handleError]);

  useEffect(() => {
    api('platoons.php').then((r) => setPlatoons(r.data)).catch(handleError);
    api('schedules.php').then((r) => setSchedules(r.data)).catch(handleError);
  }, [handleError]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const set = (key) => (e) => setF((old) => ({ ...old, [key]: e.target.value }));

  async function exportFormationAttendance() {
    if (!f.schedule_id) {
      notify('error', 'Select a training formation first.');
      return;
    }
    setExporting(true);
    try {
      await downloadApiFile(`attendance-export.php?schedule_id=${encodeURIComponent(f.schedule_id)}`, 'ROTC-Formation-Attendance.docx');
      notify('success', 'Word attendance document downloaded with a print-ready sheet for each platoon.');
    } catch (error) {
      handleError(error);
    } finally {
      setExporting(false);
    }
  }

  async function exportFormationExcel() {
    if (!f.schedule_id) { notify('error', 'Select a training session first.'); return; }
    setExporting(true);
    try {
      await downloadApiFile(`attendance-export-workbook.php?schedule_id=${encodeURIComponent(f.schedule_id)}`, 'ADSSU-ROTC-Formation-Attendance.xlsx');
      notify('success', 'Excel workbook with class record, platoon sheets, and IN/OUT log downloaded.');
    } catch (error) { handleError(error); } finally { setExporting(false); }
  }

  function changeStatus(row, status) {
    if (status === row.status) return;
    setActionDialog({ type: 'prompt', title: 'Correct attendance status',
      message: `Correct ${row.first_name} ${row.last_name}'s status from ${row.status} to ${status}. This reason is stored in the attendance audit history.`,
      inputLabel: 'Correction reason (at least 5 characters)', minLength: 5,
      onCancel: () => load(),
      onConfirm: async (reason) => {
        try {
          const res = await api(`attendance.php?id=${row.attendance_id}`, 'PUT', { status, reason });
          notify('success', res.message);
          load();
        } catch (err) { handleError(err); load(); }
      },
    });
  }

  const visible = rows.slice((page - 1) * perPage, page * perPage);
  const filtered = Object.values(f).some((v) => String(v).trim());
  const clear = () => setF({ q: '', schedule_id: '', platoon_id: '', status: '', date: '' });
  const events = viewMode === 'events';
  const switchTo = (mode) => { setViewMode(mode); setF((old) => ({ ...old, status: '' })); };

  return (
    <div className="stack tac-view tac-records-view">
      <PageHead title="Attendance records">Review attendance by training session. Status changes require a reason and remain in the audit history.</PageHead>

      <section className="panel">
        <div className="view-switch">
          <div className="segmented" role="group" aria-label="Record view">
            <button type="button" aria-pressed={!events} onClick={() => switchTo('summary')}>Daily summaries</button>
            <button type="button" aria-pressed={events} onClick={() => switchTo('events')}>IN and OUT log</button>
          </div>
        </div>
        <div className="toolbar">
          <SearchBox value={f.q} onChange={set('q')} placeholder="Search by name or student ID" label="Search attendance by cadet name or student ID" />
          <select aria-label="Training formation / activity" value={f.schedule_id} onChange={set('schedule_id')}>
            <option value="">All training formations / activities</option>
            {schedules.map((s) => <option key={s.schedule_id} value={s.schedule_id}>{formatDate(s.training_date)}, {s.activity_name}</option>)}
          </select>
          <select aria-label="Platoon" value={f.platoon_id} onChange={set('platoon_id')}>
            <option value="">All platoons</option>
            {platoons.map((p) => <option key={p.platoon_id} value={p.platoon_id}>{p.platoon_name}</option>)}
          </select>
          <select aria-label={events ? 'Event type' : 'Status'} value={f.status} onChange={set('status')}>
            <option value="">{events ? 'All events' : 'All statuses'}</option>
            {(events ? ['IN', 'OUT'] : statuses).map((s) => <option key={s}>{s}</option>)}
          </select>
          <input type="date" aria-label="Training date" value={f.date} onChange={set('date')} />
          {filtered && <button type="button" className="btn btn-quiet" onClick={clear}>Clear filters</button>}
          <button type="button" className="btn btn-secondary" onClick={exportFormationAttendance} disabled={!f.schedule_id || exporting} title={!f.schedule_id ? 'Select a training formation first' : 'Export a print-ready Word attendance sheet'}>
            <Icon name="download" size={17} />{exporting ? 'Exporting…' : 'Export Word'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={exportFormationExcel} disabled={!f.schedule_id || exporting} title={!f.schedule_id ? 'Select a training formation first' : 'Export class record, platoon sheets, and full IN/OUT log'}>
            <Icon name="file-spreadsheet" size={17} />{exporting ? 'Exporting…' : 'Export Excel'}
          </button>
        </div>
        <p className="muted" style={{ margin: '0 0 14px', fontSize: '0.84rem' }}>Select one training session to export a print-ready Word document or an Excel workbook with the class record, platoon sheets, and full IN/OUT event log. Exports use the saved session roster, including historical platoon assignments.</p>
        <div className="table-wrap tac-table-wrap">
          <table className="tac-table">
            {events ? (
              <>
                <thead><tr><th>Cadet</th><th>Platoon</th><th>Activity</th><th>Event</th><th>Time recorded</th><th>Source</th></tr></thead>
                <tbody>
                  {visible.length === 0 && <tr><td colSpan="6"><Empty title="No IN or OUT events found">Legacy records are preserved; only actual IN / OUT scans appear in this view.</Empty></td></tr>}
                  {visible.map((r) => (
                    <tr key={r.log_id}>
                      <td data-label="Cadet" data-card-wide><span className="primary">{r.last_name}, {r.first_name}</span><span className="secondary mono">{r.student_id}</span></td>
                      <td data-label="Platoon">{r.platoon_name ? <span className="tag">{r.platoon_name}</span> : <span className="muted">None</span>}</td>
                      <td data-label="Activity">{r.activity_name}<span className="secondary">{formatDate(r.training_date)}</span></td>
                      <td data-label="Event"><Status value={r.event_type} /></td>
                      <td data-label="Time recorded" className="mono-cell">{formatDateTime(r.recorded_at)}</td>
                      <td data-label="Source" data-card-wide>{r.source}</td>
                    </tr>
                  ))}
                </tbody>
              </>
            ) : (
              <>
                <thead><tr><th>Cadet</th><th>Platoon</th><th>Activity</th><th>Time recorded</th><th>Status</th><th>Correction history</th></tr></thead>
                <tbody>
                  {visible.length === 0 && <tr><td colSpan="6"><Empty title={filtered ? 'No records match these filters' : 'No attendance records yet'}>{filtered ? 'Clear a filter to widen the search.' : 'Records appear here after the first scan or manual entry.'}</Empty></td></tr>}
                  {visible.map((r) => (
                    <tr key={r.attendance_id}>
                      <td data-label="Cadet" data-card-wide><span className="primary">{r.last_name}, {r.first_name}</span><span className="secondary mono">{r.student_id}</span></td>
                      <td data-label="Platoon">{r.platoon_name ? <span className="tag">{r.platoon_name}</span> : <span className="muted">None</span>}</td>
                      <td data-label="Activity">{r.activity_name}<span className="secondary">{formatDate(r.training_date)}</span></td>
                      <td data-label="Time recorded" className="mono-cell">{formatDateTime(r.time_recorded)}<span className="secondary" style={{ fontFamily: 'var(--font-sans)' }}>{r.method}</span></td>
                      <td data-label="Status">
                        <select className={`status-select status-${r.status.toLowerCase()}`} value={r.status} onChange={(e) => changeStatus(r, e.target.value)} aria-label={`Change status for ${r.first_name} ${r.last_name}`}>
                          {statuses.map((s) => <option key={s}>{s}</option>)}
                        </select>
                      </td>
                      <td data-label="Correction history" data-card-wide>{r.correction_reason ? <span className="secondary" title={r.correction_reason}>Corrected: {r.correction_reason}</span> : <span className="muted">No corrections</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </>
            )}
          </table>
        </div>
        <Pager page={page} perPage={perPage} total={rows.length} onPage={setPage} />
      </section>
      <ActionDialog dialog={actionDialog} onClose={() => setActionDialog(null)} />
    </div>
  );
}

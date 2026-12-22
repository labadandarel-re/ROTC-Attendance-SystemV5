import { useCallback, useEffect, useState } from 'react';
import { api, downloadApiFile, formatDate, formatTime } from '../api.js';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';
import Status from './Status.jsx';

const initialFilters = { from: '', to: '', schedule_id: '', platoon_id: '', status: '', q: '' };
export default function Reports({ notify, handleError }) {
  const [filters, setFilters] = useState(initialFilters);
  const [rows, setRows] = useState([]);
  const [totals, setTotals] = useState({ Present: 0, Late: 0, Absent: 0, Excused: 0 });
  const [schedules, setSchedules] = useState([]);
  const [platoons, setPlatoons] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const set = (key, value) => setFilters((current) => ({ ...current, [key]: value }));

  useEffect(() => { Promise.all([api('schedules.php'), api('platoons.php')]).then(([s, p]) => { setSchedules(s.data || []); setPlatoons(p.data || []); }).catch(handleError); }, [handleError]);
  const query = useCallback(() => {
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));
    setLoading(true);
    api(`reports.php?${params.toString()}`).then((r) => { setRows(r.data || []); setTotals(r.totals || totals); setLoaded(true); }).catch(handleError).finally(() => setLoading(false));
  }, [filters, handleError]);

  async function exportCsv() {
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));
    try { await downloadApiFile(`reports.php?action=csv&${params.toString()}`, 'ADSSU-ROTC-Attendance.csv'); notify('success', 'CSV report downloaded.'); }
    catch (error) { handleError(error); }
  }
  async function exportExcel() {
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));
    try { await downloadApiFile(`reports.php?action=xls&${params.toString()}`, 'ADSSU-ROTC-Attendance-Report.xls'); notify('success', 'Excel report downloaded.'); }
    catch (error) { handleError(error); }
  }
  function printReport() { window.print(); }

  return <div className="stack report-page tac-view tac-reports-view">
    <PageHead title="Reports" actions={<><button className="btn btn-secondary" onClick={exportCsv} disabled={!loaded || !rows.length}>Export CSV</button><button className="btn btn-secondary" onClick={exportExcel} disabled={!loaded || !rows.length}>Export Excel</button><button className="btn btn-primary" onClick={printReport} disabled={!loaded || !rows.length}>Print / Save PDF</button></>}>
      Build attendance summaries using dates, training sessions, platoons, status, or cadet search. Export the filtered results to Excel or CSV, or choose Print / Save PDF for a PDF copy.
    </PageHead>
    <section className="panel no-print"><div className="panel-head"><h2 className="title-3">Report filters</h2></div><div className="panel-body">
      <div className="field-row">
        <div className="field"><label htmlFor="report-from">From date</label><input id="report-from" type="date" value={filters.from} onChange={(e) => set('from', e.target.value)}/></div>
        <div className="field"><label htmlFor="report-to">To date</label><input id="report-to" type="date" value={filters.to} onChange={(e) => set('to', e.target.value)}/></div>
      </div>
      <div className="field-row">
        <div className="field"><label htmlFor="report-session">Training session</label><select id="report-session" value={filters.schedule_id} onChange={(e) => set('schedule_id', e.target.value)}><option value="">All sessions</option>{schedules.map((s) => <option value={s.schedule_id} key={s.schedule_id}>{formatDate(s.training_date)} · {s.activity_name}</option>)}</select></div>
        <div className="field"><label htmlFor="report-platoon">Platoon</label><select id="report-platoon" value={filters.platoon_id} onChange={(e) => set('platoon_id', e.target.value)}><option value="">All platoons</option>{platoons.map((p) => <option value={p.platoon_id} key={p.platoon_id}>{p.platoon_name}</option>)}</select></div>
      </div>
      <div className="field-row">
        <div className="field"><label htmlFor="report-status">Attendance status</label><select id="report-status" value={filters.status} onChange={(e) => set('status', e.target.value)}><option value="">All statuses</option>{['Present','Late','Absent','Excused'].map((s) => <option key={s}>{s}</option>)}</select></div>
        <div className="field"><label htmlFor="report-q">Search cadet</label><input id="report-q" value={filters.q} onChange={(e) => set('q', e.target.value)} placeholder="Name or Student ID"/></div>
      </div>
      <div className="page-actions"><button className="btn btn-primary" onClick={query} disabled={loading}>{loading ? 'Loading…' : 'Generate report'}</button><button className="btn btn-secondary" onClick={() => { setFilters(initialFilters); setRows([]); setLoaded(false); }}>Clear filters</button></div>
    </div></section>
    {loaded && <>
      <dl className="stats tac-kpi-grid" style={{ margin: 0 }}>{Object.entries(totals).map(([label, value]) => <div className="stat" key={label}><dt className="stat-label">{label}</dt><dd className="stat-value">{value}</dd></div>)}</dl>
      <section className="panel"><div className="panel-head"><div><h2 className="title-3">Attendance results</h2><p className="caption-5">{rows.length.toLocaleString()} record(s) · generated from the database</p></div></div>
        {rows.length === 0 ? <Empty title="No records match these filters">Try a wider date range or remove one of the filters.</Empty> : <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Date</th><th>Cadet</th><th>Training</th><th>Platoon</th><th>Status</th><th>IN / OUT</th></tr></thead><tbody>{rows.map((r) => <tr key={r.attendance_id}><td data-label="Date" className="mono-cell">{formatDate(r.training_date)}</td><td data-label="Cadet" data-card-wide><span className="primary">{r.last_name}, {r.first_name}</span><span className="secondary mono">{r.student_id} · {r.course} {r.year_level}</span></td><td data-label="Training">{r.activity_name}<span className="secondary">{formatTime(r.start_time)}</span></td><td data-label="Platoon">{r.platoon_name || 'Unassigned'}</td><td data-label="Status"><Status value={r.status}/></td><td data-label="IN / OUT" className="mono-cell"><span className="secondary">IN {r.first_in_at || '—'}</span><span className="secondary">OUT {r.last_out_at || '—'}</span></td></tr>)}</tbody></table></div>}
      </section>
    </>}
  </div>;
}

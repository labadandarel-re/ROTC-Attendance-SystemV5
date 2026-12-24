import { useCallback, useEffect, useState } from 'react';
import { api, formatDate, formatTime, formatDateTime } from '../api.js';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Status from './Status.jsx';
import Empty from './Empty.jsx';
import PhilippineClock from './PhilippineClock.jsx';
import TacticalCard from './TacticalCard.jsx';

const pct = (n, total) => total ? Math.round((n / total) * 100) : 0;
function shortDate(value) { return formatDate(value).replace(/,\s*\d{4}$/, ''); }
function readinessPct(platoon) {
  const roster = Number(platoon.cadets || 0);
  return roster ? Math.round(((Number(platoon.present || 0) + Number(platoon.late || 0)) / roster) * 100) : 0;
}

export default function Dashboard({ handleError, goto }) {
  const [d, setD] = useState(null);
  const [sessionId, setSessionId] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async (id = '') => {
    setLoading(true);
    try { const result = await api(`dashboard.php${id ? `?schedule_id=${id}` : ''}`); setD(result); setSessionId(result.selected_session?.schedule_id ? String(result.selected_session.schedule_id) : ''); }
    catch (error) { handleError(error); }
    finally { setLoading(false); }
  }, [handleError]);
  useEffect(() => { load(); }, [load]);

  if (!d && loading) return <div className="stack tac-view tac-dashboard" aria-busy="true"><div className="skeleton sk-stats"/><div className="grid-2"><div className="skeleton sk-panel"/><div className="skeleton sk-panel"/></div></div>;
  if (!d) return <div className="panel tac-view tac-dashboard"><Empty title="Dashboard could not be loaded">Check the database connection and try again.</Empty><button className="btn btn-primary" onClick={() => load()}>Try again</button></div>;

  const totals = d.totals || {};
  const recorded = ['Present','Late','Absent','Excused'].reduce((sum, key) => sum + Number(totals[key] || 0), 0);
  const roster = Number(totals.session_roster || 0);
  const stats = [
    { label: 'Active cadets', value: d.counts.cadets, icon: 'users', note: 'Current unit roster' },
    { label: 'Present', value: totals.Present || 0, icon: 'checkCircle', note: 'Selected session' },
    { label: 'Late', value: totals.Late || 0, icon: 'clock', note: 'Selected session' },
    { label: 'Absent', value: totals.Absent || 0, icon: 'warning', note: 'Selected session' },
  ];
  const current = d.selected_session;

  return <div className="stack tac-view tac-dashboard">
    <PageHead title="Operations dashboard" actions={<div className="dashboard-page-actions"><span className="dashboard-online-pill" title="Unique accounts with activity in the last five minutes"><span className="dashboard-online-dot" aria-hidden="true" />{Number(d.counts.online_users || 0).toLocaleString()} active <small>last 5 min</small></span><PhilippineClock/></div>}>Good day. Here is the current unit attendance and training overview.</PageHead>
    <TacticalCard as="section" className="dashboard-welcome"><div><p className="eyebrow">ADSSU ROTC · ADMIN / S1</p><h2 className="title-2">Unit readiness at a glance</h2><p className="muted caption-5">Select a training session to view its live roster and attendance totals.</p></div><div className="dashboard-quick"><button className="btn btn-primary" onClick={() => goto('scan')}><Icon name="scan" size={17}/>Scan attendance</button><button className="btn btn-secondary" onClick={() => goto('cadets')}><Icon name="plus" size={17}/>Register cadet</button></div></TacticalCard>
    <div className="stats dashboard-stats tac-kpi-grid" style={{ margin: 0 }}>
      {stats.map((item) => <div className="stat" key={item.label}><div className="stat-top"><dt className="stat-label">{item.label}</dt><Icon name={item.icon} size={18}/></div><dd className="stat-value">{Number(item.value || 0).toLocaleString()}</dd><p className="caption-5 muted">{item.note}</p></div>)}
    </div>
    <section className="panel tac-panel tac-corners dashboard-announcements" aria-labelledby="dashboard-announcements-title">
      <div className="panel-head"><div><h2 id="dashboard-announcements-title" className="title-3">Unit announcements</h2><p className="caption-5">Current notices published by Admin / S1 Personnel.</p></div><button className="btn btn-secondary btn-sm" onClick={() => goto('announcements')}>Manage announcements</button></div>
      {(d.announcements || []).length === 0 ? <div className="panel-body"><p className="muted">There are no active announcements at this time.</p></div> : <div className="dashboard-announcement-list">{d.announcements.map((item) => <button type="button" className="dashboard-announcement" key={item.announcement_id} onClick={() => goto('announcements')} aria-label={`Open announcements to read: ${item.title}`}><span className="dashboard-announcement-meta"><span className={`priority priority-${String(item.priority).toLowerCase()}`}>{item.priority}</span><span className="caption-5 muted">{formatDateTime(item.publish_at || item.created_at)}</span></span><span className="dashboard-announcement-title">{item.title}</span><span className="dashboard-announcement-copy">{item.message}</span><span className="dashboard-announcement-open">Read full announcement <span aria-hidden="true">→</span></span></button>)}</div>}
    </section>
    <div className="grid-2">
      <section className="panel">
        <div className="panel-head"><div><h2 className="title-3">Training attendance</h2><p className="caption-5">Totals are for the selected session, not all historical scans.</p></div></div>
        <div className="panel-body">
          <div className="field"><label htmlFor="dashboard-session">Training session</label><select id="dashboard-session" value={sessionId} onChange={(e) => { setSessionId(e.target.value); load(e.target.value); }}><option value="">Select a session today</option>{(d.sessions_today || []).map((s) => <option key={s.schedule_id} value={s.schedule_id}>{s.activity_name} · {s.session_status}</option>)}</select></div>
          {current ? <>
            <div className="session-summary"><div><p className="primary">{current.activity_name}</p><p className="caption-5 muted">{formatDate(current.training_date)} · {formatTime(current.start_time)}–{formatTime(current.end_time)} · {current.location || 'Location not set'}</p></div><span className={`tag tag-${String(current.session_status).toLowerCase()}`}>{current.session_status}</span></div>
            <div className="bar" role="img" aria-label={`Attendance records: ${recorded} of ${roster}`}>
              {['Present','Late','Absent','Excused'].filter((key) => Number(totals[key]) > 0).map((key) => <span key={key} className={`b-${key.toLowerCase()}`} style={{ flex: Number(totals[key]) }}/>) }
            </div>
            <div className="breakdown">{['Present','Late','Absent','Excused'].map((key) => <div key={key}><Status value={key}/><span className="mono body-5">{totals[key] || 0}</span><span className="mono muted caption-5">{pct(totals[key] || 0, roster)}%</span></div>)}<div><span className="muted">Not yet recorded</span><span className="mono body-5">{Math.max(0, roster - recorded)}</span><span className="mono muted caption-5">{pct(Math.max(0, roster - recorded), roster)}%</span></div></div>
            <div className="session-footnote"><span>{recorded} of {roster} rostered cadets recorded</span><strong>{pct(recorded, roster)}%</strong></div>
          </> : <Empty title="No training session selected">Create a training session or select another date from Training sessions.</Empty>}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head"><div><h2 className="title-3">Today's schedule</h2><p className="caption-5">Training activities scheduled for today.</p></div><button className="btn btn-secondary btn-sm" onClick={() => goto('schedules')}>Manage</button></div>
        {(d.sessions_today || []).length === 0 ? <Empty title="No training scheduled today">Your upcoming sessions will appear here.</Empty> : <ul className="agenda">{d.sessions_today.map((s) => <li key={s.schedule_id}><span className="when">{formatTime(s.start_time)}</span><div><p className="title-4">{s.activity_name}</p><p className="caption-5 muted">{s.platoon_names || 'All active cadets'} · {s.roster_count} cadets</p></div><span className={`tag tag-${String(s.session_status).toLowerCase()}`}>{s.session_status}</span></li>)}</ul>}
        <div className="panel-body dashboard-request-link"><button className="btn btn-secondary btn-block" onClick={() => goto('corrections')}><Icon name="clipboard" size={17}/>Review correction requests <span className="count-pill">{d.counts.pending_requests || 0}</span></button></div>
      </section>
    </div>
    <section className="panel">
      <div className="panel-head"><div><h2 className="title-3">Attendance by formation</h2><p className="caption-5">Cadets are grouped by the formation assigned to their registered platoon.</p></div></div>
      <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Formation</th><th className="num">Total force</th><th className="num">Present / Late</th><th className="num">Absent</th><th className="num">Remaining</th></tr></thead><tbody>
        {(d.formations || []).length === 0 ? <tr><td colSpan="5"><Empty title="No formation breakdown">Select a training session with a saved roster.</Empty></td></tr> : d.formations.map((f) => <tr key={f.formation_name}><td data-label="Formation" className="title-4">{f.formation_name}</td><td data-label="Total force" className="num mono-cell">{Number(f.cadets).toLocaleString()}</td><td data-label="Present / Late" className="num mono-cell">{Number(f.present).toLocaleString()}</td><td data-label="Absent" className="num mono-cell">{Number(f.absent).toLocaleString()}</td><td data-label="Remaining" className="num mono-cell">{Number(f.remaining).toLocaleString()}</td></tr>)}
      </tbody></table></div>
    </section>
    <div className="grid-2">
      <section className="panel"><div className="panel-head"><h2 className="title-3">Attendance by platoon</h2></div><div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Platoon</th><th className="num">Roster</th><th className="num">Present</th><th className="num">Late</th><th className="num">Absent</th></tr></thead><tbody>{(d.platoons || []).length === 0 ? <tr><td colSpan="5"><Empty title="No platoon breakdown">Select a session with assigned cadets to see the breakdown.</Empty></td></tr> : d.platoons.map((p) => <tr key={p.platoon_name}><td data-label="Platoon" data-card-wide className="title-4"><span>{p.platoon_name}</span><div className="tac-progress"><div className="tac-progress-meta"><span>Readiness</span><strong>{readinessPct(p)}%</strong></div><div className="tac-progress-track" role="progressbar" aria-label={`${p.platoon_name} readiness`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={readinessPct(p)}><span className="tac-progress-fill" style={{ '--t-progress': `${readinessPct(p)}%` }} /></div></div></td><td data-label="Roster" className="num mono-cell">{p.cadets}</td><td data-label="Present" className="num mono-cell">{p.present}</td><td data-label="Late" className="num mono-cell">{p.late}</td><td data-label="Absent" className="num mono-cell">{p.absent}</td></tr>)}</tbody></table></div></section>
      <section className="panel"><div className="panel-head"><h2 className="title-3">Recent attendance scans</h2><button className="btn btn-secondary btn-sm" onClick={() => goto('records')}>View records</button></div><div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Cadet</th><th>Activity</th><th>Event</th></tr></thead><tbody>{(d.recent || []).length === 0 ? <tr><td colSpan="3"><Empty title="No scans recorded">Successful IN and OUT scans will appear here.</Empty></td></tr> : d.recent.map((r) => <tr key={r.log_id}><td data-label="Cadet" data-card-wide><span className="primary">{r.first_name} {r.last_name}</span><span className="secondary mono">{r.student_id}</span></td><td data-label="Activity">{r.activity_name}<span className="secondary">{formatDateTime(r.recorded_at)}</span></td><td data-label="Event"><Status value={r.event_type}/></td></tr>)}</tbody></table></div></section>
    </div>
    <section className="panel">
      <div className="panel-head"><div><h2 className="title-3">Attendance station activity</h2><p className="caption-5">Officer accounts and recorded scan activity for the selected session.</p></div><button className="btn btn-secondary btn-sm" onClick={() => goto('officers')}>Manage officers</button></div>
      <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Officer</th><th>Station</th><th className="num">Successful scan events</th><th>Last recorded scan</th><th>Account</th></tr></thead><tbody>
        {(d.stations || []).length === 0 ? <tr><td colSpan="5"><Empty title="No attendance officers configured">Add limited-access scanner accounts in Attendance officers.</Empty></td></tr> : d.stations.map((station) => <tr key={station.user_id}><td data-label="Officer" className="title-4">{station.display_name || station.username}</td><td data-label="Station">{station.station_name || 'Not assigned'}</td><td data-label="Successful scan events" className="num mono-cell">{Number(station.scans || 0).toLocaleString()}</td><td data-label="Last recorded scan">{station.last_scan ? formatDateTime(station.last_scan) : 'No scans recorded'}</td><td data-label="Account">{Number(station.is_active) ? <span className="tag tag-present">Active</span> : <span className="tag">Inactive</span>}</td></tr>)}
      </tbody></table></div>
    </section>
    <p className="caption-5 muted">Active cadets: {d.counts.cadets} · Active platoons: {d.counts.platoons} · Total attendance summaries: {d.counts.records} · {loading ? 'Refreshing…' : 'Connected to the live database'}</p>
  </div>;
}

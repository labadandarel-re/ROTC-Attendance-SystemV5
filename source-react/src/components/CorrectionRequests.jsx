import { useCallback, useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';
import Status from './Status.jsx';

export default function CorrectionRequests({ role = 'admin', notify, handleError, schedules = [] }) {
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('Pending');
  const [reviewing, setReviewing] = useState(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ schedule_id: '', requested_status: 'Present', reason: '' });
  const load = useCallback(() => api(`correction-requests.php${role === 'admin' && filter !== 'All' ? `?status=${filter}` : ''}`).then((r) => setRows(r.data || [])).catch(handleError), [role, filter, handleError]);
  useEffect(() => { load(); }, [load]);

  const selectedSchedule = schedules.find((item) => String(item.schedule_id) === String(form.schedule_id));
  const allowedRequestedStatuses = selectedSchedule?.session_status === 'Closed' ? ['Present', 'Late', 'Absent', 'Excused'] : ['Present', 'Late', 'Excused'];

  async function submitRequest(event) {
    event.preventDefault(); setSubmitting(true);
    try { const r = await api('correction-requests.php', 'POST', form); notify('success', r.message); setForm({ schedule_id: '', requested_status: 'Present', reason: '' }); await load(); }
    catch (error) { handleError(error); } finally { setSubmitting(false); }
  }
  async function decide(decision) {
    if (!reviewing) return; setSubmitting(true);
    try { const r = await api(`correction-requests.php?id=${reviewing.request_id}`, 'PUT', { decision, admin_note: note }); notify('success', r.message); setReviewing(null); setNote(''); await load(); }
    catch (error) { handleError(error); } finally { setSubmitting(false); }
  }

  if (role !== 'admin') return <div className="stack tac-view tac-correction-requests">
    <PageHead title="Attendance correction requests">Report a missing or incorrect attendance record. Admin / S1 Personnel will review your request.</PageHead>
    <section className="panel"><div className="panel-head"><h2 className="title-3">Submit a request</h2></div><form className="panel-body" onSubmit={submitRequest}>
      <div className="field"><label htmlFor="request-session">Training session</label><select id="request-session" required value={form.schedule_id} onChange={(e) => { const next = schedules.find((s) => String(s.schedule_id) === e.target.value); setForm({ ...form, schedule_id: e.target.value, requested_status: next?.session_status === 'Closed' ? form.requested_status : (form.requested_status === 'Absent' ? 'Present' : form.requested_status) }); }}><option value="">Select a training session</option>{schedules.filter((s) => ['Open','Closed'].includes(s.session_status)).map((s) => <option value={s.schedule_id} key={s.schedule_id}>{formatDate(s.training_date)} · {s.activity_name} · {s.session_status}</option>)}</select></div>
      <div className="field"><label htmlFor="request-status">Correct attendance status requested</label><select id="request-status" value={allowedRequestedStatuses.includes(form.requested_status) ? form.requested_status : 'Present'} onChange={(e) => setForm({ ...form, requested_status: e.target.value })}>{allowedRequestedStatuses.map((s) => <option key={s}>{s}</option>)}</select><p className="field-help">Absent may only be requested after the training session is closed.</p></div>
      <div className="field"><label htmlFor="request-reason">Explain what happened</label><textarea id="request-reason" rows="4" minLength="12" maxLength="1000" required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Example: I attended the training, but my QR scan did not register..."/><p className="field-help">Please provide at least 12 characters. Do not include passwords or other sensitive information.</p></div>
      <button className="btn btn-primary" disabled={submitting || !form.schedule_id}>{submitting ? 'Sending…' : 'Submit correction request'}</button>
    </form></section>
    <section className="panel"><div className="panel-head"><h2 className="title-3">My requests</h2></div>{rows.length === 0 ? <Empty title="No requests submitted">Requests and their review status will appear here.</Empty> : <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Training</th><th>Requested status</th><th>Request status</th><th>Admin response</th></tr></thead><tbody>{rows.map((r) => <tr key={r.request_id}><td data-label="Training">{r.activity_name}<span className="secondary">{formatDate(r.training_date)}</span></td><td data-label="Requested"><Status value={r.requested_status}/></td><td data-label="Request status">{r.status}</td><td data-label="Admin response">{r.admin_note || 'Awaiting review'}</td></tr>)}</tbody></table></div>}</section>
  </div>;

  return <div className="stack tac-view tac-correction-requests">
    <PageHead title="Correction requests">Review cadet-submitted attendance corrections. Approved changes are written to the attendance record and audit history.</PageHead>
    <section className="panel"><div className="toolbar"><select aria-label="Filter requests" value={filter} onChange={(e) => setFilter(e.target.value)}>{['Pending','Approved','Rejected','All'].map((s) => <option key={s}>{s}</option>)}</select><span className="muted caption-5">{rows.length} request{rows.length === 1 ? '' : 's'}</span></div>
      {rows.length === 0 ? <Empty title="No correction requests">There are no requests in this view.</Empty> : <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Cadet</th><th>Training</th><th>Current</th><th>Requested</th><th>Reason</th><th>Status</th><th>Action</th></tr></thead><tbody>{rows.map((r) => <tr key={r.request_id}><td data-label="Cadet" data-card-wide><span className="primary">{r.last_name}, {r.first_name}</span><span className="secondary mono">{r.student_id} · {r.platoon_name || 'Unassigned'}</span></td><td data-label="Training">{r.activity_name}<span className="secondary">{formatDate(r.training_date)}</span></td><td data-label="Current">{r.original_status ? <Status value={r.original_status}/> : 'No record'}</td><td data-label="Requested"><Status value={r.requested_status}/></td><td data-label="Reason">{r.reason}</td><td data-label="Status">{r.status}</td><td data-label="Action" data-card-wide>{r.status === 'Pending' && <button className="btn btn-secondary btn-sm" onClick={() => { setReviewing(r); setNote(''); }}>Review</button>}</td></tr>)}</tbody></table></div>}</section>
    {reviewing && <div className="modal-backdrop" onClick={() => setReviewing(null)}><section className="panel modal" role="dialog" aria-modal="true" aria-labelledby="review-title" onClick={(e) => e.stopPropagation()}><div className="panel-head"><div><h2 className="title-3" id="review-title">Review request</h2><p className="caption-5">{reviewing.last_name}, {reviewing.first_name} · {reviewing.activity_name}</p></div><button className="btn btn-quiet icon-btn" onClick={() => setReviewing(null)} aria-label="Close"><span aria-hidden="true">×</span></button></div><div className="panel-body"><p><strong>Cadet explanation</strong></p><p className="announcement-message">{reviewing.reason}</p><p style={{ marginTop: 12 }}><strong>Requested status:</strong> <Status value={reviewing.requested_status}/></p><div className="field" style={{ marginTop: 16 }}><label htmlFor="review-note">Admin note {reviewing.requested_status === 'Rejected' ? '(required when rejecting)' : '(optional)'}</label><textarea id="review-note" rows="3" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add the decision note..." /></div><div className="page-actions"><button className="btn btn-primary" disabled={submitting} onClick={() => decide('Approved')}>Approve correction</button><button className="btn btn-danger" disabled={submitting || note.trim().length < 5} onClick={() => decide('Rejected')}>Reject request</button><button className="btn btn-secondary" onClick={() => setReviewing(null)}>Cancel</button></div></div></section></div>}
  </div>;
}

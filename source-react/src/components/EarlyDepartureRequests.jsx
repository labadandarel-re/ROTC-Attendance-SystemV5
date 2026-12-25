import { useCallback, useEffect, useState } from 'react';
import { api, formatDate, formatDateTime } from '../api.js';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';

const REQUEST_FILTERS = ['Pending','Approved','Rejected','Superseded','All'];

function StatusTag({ value }) {
  const key = String(value || 'pending').toLowerCase();
  const className = key === 'approved' ? 'tag-present'
    : key === 'rejected' ? 'tag-absent'
      : key === 'superseded' ? 'tag'
        : 'tag-warning';
  return <span className={`tag ${className}`}>{value || 'Pending'}</span>;
}

export default function EarlyDepartureRequests({ role = 'cadet', notify, handleError }) {
  const [rows,setRows] = useState([]);
  const [eligible,setEligible] = useState([]);
  const [filter,setFilter] = useState('Pending');
  const [attendanceId,setAttendanceId] = useState('');
  const [reason,setReason] = useState('');
  const [reviewing,setReviewing] = useState(null);
  const [note,setNote] = useState('');
  const [busy,setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const suffix = role === 'cadet' || filter === 'All' ? '' : `?status=${encodeURIComponent(filter)}`;
      const result = await api(`early-departure-requests.php${suffix}`);
      setRows(result.data || []);
      setEligible(result.eligible_attendance || []);
    } catch (error) { handleError(error); }
  },[role,filter,handleError]);

  useEffect(() => { load(); },[load]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api('early-departure-requests.php','POST',{
        attendance_id:Number(attendanceId),
        reason:reason.trim(),
      });
      notify('success',result.message || 'Explanation submitted for review.');
      setAttendanceId('');
      setReason('');
      await load();
    } catch (error) { handleError(error); }
    finally { setBusy(false); }
  }

  async function decide(decision) {
    if (!reviewing) return;
    setBusy(true);
    try {
      const result = await api(`early-departure-requests.php?id=${reviewing.request_id}`,'PUT',{
        decision,
        review_note:note.trim(),
      });
      notify('success',result.message || 'Review saved.');
      setReviewing(null);
      setNote('');
      await load();
    } catch (error) { handleError(error); }
    finally { setBusy(false); }
  }

  if (role === 'cadet') {
    return <div className="stack tac-view tac-early-departure">
      <PageHead title="Early departure explanations">
        Use this form when you recorded Time In but an officer permitted you to leave before the activity ended, so you could not record Time Out. This is an explanation for review, not a substitute Time Out.
      </PageHead>
      <section className="panel">
        <div className="panel-head"><div><h2 className="title-3">Submit an explanation</h2><p className="caption-5">Only sessions with a verified Time In and no Time Out are available.</p></div></div>
        {eligible.length === 0
          ? <div className="panel-body"><Empty title="No eligible attendance records">There are no sessions available for an early-departure explanation. A valid Time In with no Time Out is required.</Empty></div>
          : <form className="panel-body stack" onSubmit={submit}>
            <div className="field">
              <label htmlFor="early-departure-session">Training session</label>
              <select id="early-departure-session" required value={attendanceId} onChange={(event) => setAttendanceId(event.target.value)}>
                <option value="">Select a session</option>
                {eligible.map((item) => <option key={item.attendance_id} value={item.attendance_id}>
                  {formatDate(item.training_date)} · {item.activity_name} · Time In {formatDateTime(item.first_in_at)}
                </option>)}
              </select>
            </div>
            {attendanceId && (() => {
              const selected = eligible.find((item) => String(item.attendance_id) === String(attendanceId));
              return selected ? <div className="early-departure-time-summary">
                <span><strong>Time In:</strong> {formatDateTime(selected.first_in_at)}</span>
                <span><strong>Time Out:</strong> Not recorded</span>
              </div> : null;
            })()}
            <div className="field">
              <label htmlFor="early-departure-reason">Explain why you could not record Time Out</label>
              <textarea id="early-departure-reason" rows="5" minLength={12} maxLength={1000} required value={reason} onChange={(event) => setReason(event.target.value)}
                placeholder="Example: I attended the morning formation and recorded Time In. I began feeling unwell, and the officers permitted me to go home before the activity ended." />
              <p className="field-help">Write at least 12 characters. Explain what happened and whether an officer permitted you to leave. Do not include passwords or private account details.</p>
              <p className="caption-5 muted">{reason.length}/1000 characters</p>
            </div>
            <div className="notice notice-info"><Icon name="info" size={17}/><span>Submitting this explanation does not create a Time Out or automatically change your attendance status. Admin or your assigned Attendance Officer must review it.</span></div>
            <div className="page-actions"><button className="btn btn-primary" disabled={busy || !attendanceId || reason.trim().length < 12}>{busy ? 'Submitting…' : 'Submit explanation'}</button></div>
          </form>}
      </section>

      <section className="panel">
        <div className="panel-head"><div><h2 className="title-3">My explanations</h2><p className="caption-5">Check the review status and any decision note.</p></div><button className="btn btn-secondary btn-sm" type="button" onClick={load}><Icon name="refresh" size={16}/>Refresh</button></div>
        {rows.length === 0 ? <div className="panel-body"><Empty title="No explanations submitted">Your submitted explanations will appear here.</Empty></div>
          : <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Training session</th><th>Time In</th><th>Time Out</th><th>Reason</th><th>Review status</th><th>Reviewer note</th></tr></thead><tbody>
            {rows.map((row) => <tr key={row.request_id}>
              <td data-label="Training">{row.activity_name}<span className="secondary">{formatDate(row.training_date)}</span></td>
              <td data-label="Time In" className="mono-cell">{row.first_in_at ? formatDateTime(row.first_in_at) : '—'}</td>
              <td data-label="Time Out" className="mono-cell">{row.last_out_at ? formatDateTime(row.last_out_at) : 'Not recorded'}</td>
              <td data-label="Reason">{row.reason}</td>
              <td data-label="Review status"><StatusTag value={row.status}/></td>
              <td data-label="Reviewer note">{row.review_note || 'No note'}</td>
            </tr>)}
          </tbody></table></div>}
      </section>
    </div>;
  }

  return <div className="stack tac-view tac-early-departure">
    <PageHead title="Early departure explanations">
      Review cadet explanations for sessions where Time In was recorded but Time Out was not. Officer access is limited to the assigned platoon.
    </PageHead>
    <section className="panel">
      <div className="toolbar">
        <label className="sr-only" htmlFor="early-departure-filter">Filter explanations</label>
        <select id="early-departure-filter" value={filter} onChange={(event) => setFilter(event.target.value)}>
          {REQUEST_FILTERS.map((value) => <option key={value}>{value}</option>)}
        </select>
        <span className="muted caption-5">{rows.length} explanation{rows.length === 1 ? '' : 's'}</span>
        <button className="btn btn-secondary btn-sm" type="button" onClick={load}><Icon name="refresh" size={16}/>Refresh</button>
      </div>
      {rows.length === 0 ? <div className="panel-body"><Empty title="No early-departure explanations">There are no explanations in this view.</Empty></div>
        : <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Cadet</th><th>Training</th><th>Recorded attendance</th><th>Explanation</th><th>Status</th><th>Action</th></tr></thead><tbody>
          {rows.map((row) => <tr key={row.request_id}>
            <td data-label="Cadet" data-card-wide><span className="primary">{row.last_name}, {row.first_name}</span><span className="secondary mono">{row.student_id} · {row.platoon_name || 'Unassigned'}</span></td>
            <td data-label="Training">{row.activity_name}<span className="secondary">{formatDate(row.training_date)}</span></td>
            <td data-label="Recorded attendance"><span className="secondary">Time In: {row.first_in_at ? formatDateTime(row.first_in_at) : '—'}</span><span className="secondary">Time Out: {row.last_out_at ? formatDateTime(row.last_out_at) : 'Not recorded'}</span></td>
            <td data-label="Explanation">{row.reason}</td>
            <td data-label="Status"><StatusTag value={row.status}/></td>
            <td data-label="Action" data-card-wide>{row.status === 'Pending' ? <button className="btn btn-secondary btn-sm" type="button" onClick={() => {setReviewing(row);setNote('');}}>Review</button> : <span className="muted caption-5">{row.review_note || 'Reviewed'}</span>}</td>
          </tr>)}
        </tbody></table></div>}
    </section>
    {reviewing && <div className="modal-backdrop" onClick={() => setReviewing(null)}>
      <section className="panel modal early-departure-review-modal" role="dialog" aria-modal="true" aria-labelledby="early-departure-review-title" onClick={(event) => event.stopPropagation()}>
        <div className="panel-head"><div><h2 className="title-3" id="early-departure-review-title">Review early-departure explanation</h2><p className="caption-5">{reviewing.last_name}, {reviewing.first_name} · {reviewing.activity_name}</p></div><button className="btn btn-quiet icon-btn" type="button" onClick={() => setReviewing(null)} aria-label="Close review"><Icon name="close"/></button></div>
        <div className="panel-body stack">
          <div className="early-departure-time-summary">
            <span><strong>Time In:</strong> {reviewing.first_in_at ? formatDateTime(reviewing.first_in_at) : 'Not recorded'}</span>
            <span><strong>Time Out:</strong> {reviewing.last_out_at ? formatDateTime(reviewing.last_out_at) : 'Not recorded'}</span>
          </div>
          <div><p><strong>Cadet explanation</strong></p><p className="announcement-message">{reviewing.reason}</p></div>
          <div className="field"><label htmlFor="early-departure-review-note">Review note {reviewing.status === 'Pending' ? '(required when rejecting)' : ''}</label><textarea id="early-departure-review-note" rows="3" maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a note about your decision…"/></div>
          <div className="notice notice-warning"><Icon name="info" size={17}/><span>Approval records an authorized early departure. It does not create a Time Out or change the original Time In.</span></div>
          <div className="page-actions">
            <button className="btn btn-primary" type="button" disabled={busy || reviewing.last_out_at} onClick={() => decide('approved')}>Approve explanation</button>
            <button className="btn btn-danger" type="button" disabled={busy || note.trim().length < 5} onClick={() => decide('rejected')}>Reject explanation</button>
            <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => setReviewing(null)}>Cancel</button>
          </div>
        </div>
      </section>
    </div>}
  </div>;
}

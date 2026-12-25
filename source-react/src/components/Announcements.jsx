import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, formatDateTime } from '../api.js';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';
import Status from './Status.jsx';
import ActionDialog from './ActionDialog.jsx';

const blank = {
  title: '', message: '', priority: 'Normal', audience_type: 'all',
  status: 'Published', publish_at: '', expires_at: '', platoon_ids: [], cadet_ids: [],
};
const localInput = (value) => {
  if (!value) return '';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(raw)) return raw.replace(' ', 'T').slice(0, 16);
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};

export default function Announcements({ notify, handleError }) {
  const [rows, setRows] = useState([]);
  const [platoons, setPlatoons] = useState([]);
  const [cadets, setCadets] = useState([]);
  const [form, setForm] = useState(blank);
  const [editingId, setEditingId] = useState(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('All');
  const [actionDialog, setActionDialog] = useState(null);

  const load = useCallback(async () => {
    try {
      const [a, p] = await Promise.all([api('announcements.php'), api('platoons.php')]);
      setRows(a.data || []);
      setPlatoons(p.data || []);
    } catch (error) { handleError(error); }
  }, [handleError]);
  useEffect(() => { load(); api('cadets.php').then((r) => setCadets(r.data || [])).catch(handleError); }, [load, handleError]);

  const visible = useMemo(() => rows.filter((item) => filter === 'All' || item.status === filter), [rows, filter]);
  const setField = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const toggleRecipient = (key, value) => setForm((current) => {
    const list = current[key];
    return { ...current, [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value] };
  });

  function startCreate() { setEditingId(null); setForm({ ...blank }); setPanelOpen(true); }
  async function startEdit(item) {
    try {
      const response = await api(`announcements.php?id=${item.announcement_id}`);
      const a = response.data;
      setEditingId(a.announcement_id);
      setForm({
        title: a.title || '', message: a.message || '', priority: a.priority || 'Normal',
        audience_type: a.audience_type || 'all', status: a.status === 'Archived' ? 'Draft' : a.status,
        publish_at: localInput(a.publish_at), expires_at: localInput(a.expires_at),
        platoon_ids: a.platoon_ids || [], cadet_ids: a.cadet_ids || [],
      });
      setPanelOpen(true);
    } catch (error) { handleError(error); }
  }

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        publish_at: form.status === 'Published' ? '' : (form.publish_at || ''), expires_at: form.expires_at || '',
        platoon_ids: form.audience_type === 'platoons' ? form.platoon_ids : [],
        cadet_ids: form.audience_type === 'cadets' ? form.cadet_ids : [],
      };
      const result = await api(editingId ? `announcements.php?id=${editingId}` : 'announcements.php', editingId ? 'PUT' : 'POST', payload);
      notify('success', result.message || 'Announcement saved.');
      setPanelOpen(false); setEditingId(null); setForm({ ...blank }); await load();
    } catch (error) { handleError(error); } finally { setSaving(false); }
  }

  function archive(item) {
    setActionDialog({ type: 'confirm', tone: 'danger', title: 'Archive announcement',
      message: `Archive “${item.title}”? Cadets will no longer see it, but its history and read receipts will remain.`,
      confirmLabel: 'Archive announcement',
      onConfirm: async () => {
        try { const r = await api(`announcements.php?action=archive&id=${item.announcement_id}`, 'POST', {}); notify('success', r.message); await load(); }
        catch (error) { handleError(error); }
      },
    });
  }

  async function showDetails(item) {
    try { const r = await api(`announcements.php?id=${item.announcement_id}`); setDetail(r.data); }
    catch (error) { handleError(error); }
  }

  return (
    <div className="stack tac-view tac-announcements">
      <PageHead title="Announcements" actions={!panelOpen && <button className="btn btn-primary" onClick={startCreate}><Icon name="plus" size={17}/>Create announcement</button>}>
        Publish unit updates to all cadets, selected platoons, or selected individuals. Cadets see only notices intended for them.
      </PageHead>
      <section className="panel">
        <div className="toolbar">
          <label className="sr-only" htmlFor="announcement-filter">Filter announcements</label>
          <select id="announcement-filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {['All','Draft','Scheduled','Published','Archived'].map((v) => <option key={v}>{v}</option>)}
          </select>
          <span className="muted caption-5">{visible.length} announcement{visible.length === 1 ? '' : 's'}</span>
        </div>
        <div className="table-wrap tac-table-wrap">
          <table className="tac-table">
            <thead><tr><th>Announcement</th><th>Audience</th><th>Status</th><th>Read</th><th>Actions</th></tr></thead>
            <tbody>
              {visible.length === 0 && <tr><td colSpan="5"><Empty title="No announcements in this view">Create an announcement to share training notices and important unit updates.</Empty></td></tr>}
              {visible.map((item) => (
                <tr key={item.announcement_id}>
                  <td data-label="Announcement" data-card-wide><span className="primary">{item.title}</span><span className="secondary">{item.priority} · {item.publish_at ? formatDateTime(item.publish_at) : 'Publish when ready'}</span></td>
                  <td data-label="Audience">{item.audience_type === 'all' ? 'All cadets' : item.audience_type === 'platoons' ? `${item.platoon_count} platoon(s)` : `${item.individual_count} cadet(s)`}</td>
                  <td data-label="Status"><span className={`tag tag-${String(item.status).toLowerCase()}`}>{item.status}</span></td>
                  <td data-label="Read" className="mono-cell">{item.read_count || 0} / {item.recipient_count || 0}</td>
                  <td data-label="Actions" data-card-wide><div className="row-actions">
                    <button className="btn btn-quiet btn-sm" onClick={() => showDetails(item)}>Read receipts</button>
                    {item.status !== 'Archived' && <button className="btn btn-quiet btn-sm" onClick={() => startEdit(item)}>Edit</button>}
                    {item.status !== 'Archived' && <button className="btn btn-danger btn-sm" onClick={() => archive(item)}>Archive</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {panelOpen && <section className="panel">
        <div className="panel-head"><div><h2 className="title-3">{editingId ? 'Edit announcement' : 'New announcement'}</h2><p className="caption-5">Keep the message clear, specific, and actionable.</p></div><button className="btn btn-quiet icon-btn" onClick={() => setPanelOpen(false)} aria-label="Close form"><Icon name="close"/></button></div>
        <form className="panel-body" onSubmit={submit}>
          <div className="field"><label htmlFor="ann-title">Title</label><input id="ann-title" value={form.title} maxLength={160} onChange={(e) => setField('title', e.target.value)} required placeholder="Upcoming ROTC training" /></div>
          <div className="field"><label htmlFor="ann-message">Message</label><textarea id="ann-message" rows="5" maxLength={10000} value={form.message} onChange={(e) => setField('message', e.target.value)} required placeholder="State what cadets need to know, what to bring, where to report, and when..." /></div>
          <div className="field-row">
            <div className="field"><label htmlFor="ann-priority">Priority</label><select id="ann-priority" value={form.priority} onChange={(e) => setField('priority', e.target.value)}><option>Normal</option><option>Important</option><option>Urgent</option></select></div>
            <div className="field"><label htmlFor="ann-status">Publication status</label><select id="ann-status" value={form.status} onChange={(e) => setForm((current) => ({ ...current, status: e.target.value, ...(e.target.value === 'Published' ? { publish_at: '' } : {}) }))}><option>Draft</option><option>Scheduled</option><option>Published</option></select></div>
          </div>
          <div className="field"><label htmlFor="ann-audience">Recipients</label><select id="ann-audience" value={form.audience_type} onChange={(e) => setField('audience_type', e.target.value)}><option value="all">All active cadets</option><option value="platoons">Selected platoons</option><option value="cadets">Selected cadets</option></select></div>
          {form.audience_type === 'platoons' && <fieldset className="selection-field"><legend>Select one or more platoons</legend>{platoons.length === 0 ? <p className="muted">Create a platoon before targeting platoons.</p> : <div className="selection-grid">{platoons.map((p) => <label className="check-card" key={p.platoon_id}><input type="checkbox" checked={form.platoon_ids.includes(Number(p.platoon_id))} onChange={() => toggleRecipient('platoon_ids', Number(p.platoon_id))}/><span>{p.platoon_name}</span><small>{p.cadet_count} cadets</small></label>)}</div>}</fieldset>}
          {form.audience_type === 'cadets' && <fieldset className="selection-field"><legend>Select cadets</legend><div className="selection-grid">{cadets.map((c) => <label className="check-card" key={c.cadet_id}><input type="checkbox" checked={form.cadet_ids.includes(Number(c.cadet_id))} onChange={() => toggleRecipient('cadet_ids', Number(c.cadet_id))}/><span>{c.last_name}, {c.first_name}</span><small>{c.student_id}</small></label>)}</div></fieldset>}
          <div className="field-row">
            <div className="field"><label htmlFor="ann-publish">Publish date and time <span className="opt">(optional)</span></label><input id="ann-publish" type="datetime-local" disabled={form.status === 'Published'} value={form.publish_at} onChange={(e) => setField('publish_at', e.target.value)} /><p className="field-help">Published sends immediately. Use Scheduled to publish later. Times use Asia/Manila.</p></div>
            <div className="field"><label htmlFor="ann-expire">Expiration date and time <span className="opt">(optional)</span></label><input id="ann-expire" type="datetime-local" value={form.expires_at} onChange={(e) => setField('expires_at', e.target.value)} /></div>
          </div>
          <div className="page-actions"><button className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : editingId ? form.status === 'Published' ? 'Publish now' : 'Save changes' : form.status === 'Published' ? 'Publish now' : 'Save announcement'}</button><button type="button" className="btn btn-secondary" onClick={() => setPanelOpen(false)}>Cancel</button></div>
        </form>
      </section>}

      {detail && <div className="modal-backdrop" role="presentation" onClick={() => setDetail(null)}><section className="panel modal" role="dialog" aria-modal="true" aria-labelledby="receipt-title" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head"><div><h2 id="receipt-title" className="title-3">Read receipts</h2><p className="caption-5">{detail.title} · {detail.read_count || 0} of {detail.recipient_count || 0} recipients read</p></div><button className="btn btn-quiet icon-btn" onClick={() => setDetail(null)} aria-label="Close"><Icon name="close"/></button></div>
        <div className="panel-body">{(detail.readers || []).length ? <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Cadet</th><th>Platoon</th><th>Read at</th></tr></thead><tbody>{detail.readers.map((reader, i) => <tr key={`${reader.student_id}-${i}`}><td data-label="Cadet">{reader.last_name}, {reader.first_name}<span className="secondary mono">{reader.student_id}</span></td><td data-label="Platoon">{reader.platoon_name || 'Unassigned'}</td><td data-label="Read at">{formatDateTime(reader.read_at)}</td></tr>)}</tbody></table></div> : <Empty title="No read receipts yet">Read receipts appear when cadets open the announcement.</Empty>}</div>
      </section></div>}
      <ActionDialog dialog={actionDialog} onClose={() => setActionDialog(null)} />
    </div>
  );
}

export function CadetAnnouncements({ notify, handleError }) {
  const [items, setItems] = useState([]);
  const [opened, setOpened] = useState(null);
  const load = useCallback(() => api('announcements.php').then((r) => setItems(r.data || [])).catch(handleError), [handleError]);
  useEffect(() => { load(); }, [load]);
  async function open(item) {
    setOpened(item);
    if (!Number(item.is_read)) {
      try { await api(`announcements.php?action=read&id=${item.announcement_id}`, 'POST', {}); setItems((old) => old.map((a) => a.announcement_id === item.announcement_id ? { ...a, is_read: 1 } : a)); }
      catch (error) { handleError(error); }
    }
  }
  return <div className="stack tac-view tac-cadet-announcements">
    <PageHead title="Announcements">Important updates and training instructions from Admin / S1 Personnel.</PageHead>
    {items.length === 0 ? <section className="panel"><Empty title="You're all caught up">New announcements for your account or platoon will appear here.</Empty></section> : <div className="announcement-feed">{items.map((item) => {
      const priority = String(item.priority || 'normal').toLowerCase();
      return <button key={item.announcement_id} className={`announcement-card ${Number(item.is_read) ? '' : 'is-unread'} ${priority === 'urgent' ? 'is-urgent' : ''}`} onClick={() => open(item)} aria-label={`${priority === 'urgent' ? 'Urgent announcement. ' : ''}${item.title}`}>
        <div className="announcement-meta">{priority !== 'normal' ? <span className={`priority priority-${priority}`}>{priority === 'urgent' ? 'URGENT' : item.priority}</span> : <span aria-hidden="true" /> }<span>{Number(item.is_read) ? 'Read' : 'New'}</span></div>
        <strong>{item.title}</strong><span className="announcement-excerpt">{item.message}</span><span className="caption-5 muted">{item.audience_label} · {formatDateTime(item.publish_at || item.created_at)}</span>
      </button>;
    })}</div>}
    {opened && <div className="modal-backdrop" onClick={() => setOpened(null)}><section className={`panel modal ${String(opened.priority || '').toLowerCase() === 'urgent' ? 'announcement-urgent-modal' : ''}`} role="dialog" aria-modal="true" aria-labelledby="cadet-ann-title" onClick={(e) => e.stopPropagation()}><div className="panel-head"><div>{String(opened.priority || 'normal').toLowerCase() !== 'normal' && <span className={`priority priority-${String(opened.priority).toLowerCase()}`}>{String(opened.priority).toLowerCase() === 'urgent' ? 'URGENT' : opened.priority}</span>}<h2 id="cadet-ann-title" className="title-2" style={{ marginTop: 8 }}>{opened.title}</h2></div><button className="btn btn-quiet icon-btn" onClick={() => setOpened(null)} aria-label="Close"><Icon name="close"/></button></div><div className="panel-body"><p className="announcement-message">{opened.message}</p><p className="caption-5 muted" style={{ marginTop: 20 }}>From Admin / S1 Personnel · {formatDateTime(opened.publish_at || opened.created_at)}</p></div></section></div>}
  </div>;
}

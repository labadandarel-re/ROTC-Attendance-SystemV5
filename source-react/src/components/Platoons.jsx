import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';
import ActionDialog from './ActionDialog.jsx';

const empty = { platoon_name: '', formation_name: 'General', description: '' };

export default function Platoons({ notify, handleError }) {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState(empty);
  const [panelOpen, setPanelOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [actionDialog, setActionDialog] = useState(null);

  const load = useCallback(() => api(`platoons.php${includeInactive ? '?include_inactive=1' : ''}`).then((r) => { setRows(r.data); setLoaded(true); }).catch(handleError), [includeInactive, handleError]);
  useEffect(() => { load(); }, [load]);

  const reset = () => { setEditingId(null); setForm(empty); setPanelOpen(false); };
  const openAdd = () => { setEditingId(null); setForm(empty); setPanelOpen(true); };

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api(editingId ? `platoons.php?id=${editingId}` : 'platoons.php', editingId ? 'PUT' : 'POST', form);
      notify('success', res.message);
      reset();
      load();
    } catch (err) { handleError(err); } finally { setSaving(false); }
  }

  function remove(p) {
    setActionDialog({ type: 'confirm', tone: 'danger', title: 'Archive platoon',
      message: `Archive platoon ${p.platoon_name}? Historical training and attendance records will remain.`,
      confirmLabel: 'Archive platoon',
      onConfirm: async () => {
        try {
          const res = await api(`platoons.php?id=${p.platoon_id}`, 'DELETE');
          notify('success', res.message);
          if (editingId === p.platoon_id) reset();
          load();
        } catch (err) { handleError(err); }
      },
    });
  }

  function restore(p) {
    setActionDialog({ type: 'confirm', title: 'Restore platoon', message: `Restore ${p.platoon_name}?`,
      confirmLabel: 'Restore platoon',
      onConfirm: async () => {
        try { const res = await api(`platoons.php?action=restore&id=${p.platoon_id}`, 'POST', {}); notify('success', res.message); load(); }
        catch (err) { handleError(err); }
      },
    });
  }

  return (
    <div className="stack tac-view tac-platoons-view">
      <PageHead
        title="Platoons"
        actions={!panelOpen && <button type="button" className="btn btn-primary" onClick={openAdd}><Icon name="plus" size={18} />Add platoon</button>}
      >
        Group cadets into platoons so schedules and attendance can be filtered by unit.
      </PageHead>

      <div className={`split ${panelOpen ? '' : 'is-single'}`}>
        <section className="panel">
          <div className="toolbar"><label className="check-inline"><input type="checkbox" checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} />Include archived platoons</label></div>
          <div className="table-wrap tac-table-wrap">
            <table className="tac-table">
              <thead><tr><th>Formation</th><th>Platoon</th><th>Description</th><th className="num">Cadets</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {loaded && rows.length === 0 && (
                  <tr><td colSpan="6"><Empty title="No platoons yet" action={<button type="button" className="btn btn-primary btn-sm" onClick={openAdd}><Icon name="plus" size={16} />Add the first platoon</button>}>Create a platoon, then assign cadets to it from the Cadets page.</Empty></td></tr>
                )}
                {rows.map((p) => (
                  <tr key={p.platoon_id} className={editingId === p.platoon_id ? 'is-editing' : ''}>
                    <td data-label="Formation">{p.formation_name || 'General'}</td><td data-label="Platoon" data-card-wide className="title-4">{p.platoon_name}</td>
                    <td data-label="Description">{p.description || <span className="muted">No description</span>}</td>
                    <td data-label="Cadets" className="num mono-cell">{p.cadet_count}</td>
                    <td data-label="Status">{Number(p.is_active) ? <span className="tag tag-present">Active</span> : <span className="tag">Archived</span>}</td>
                    <td data-label="Actions" data-card-wide>
                      <div className="row-actions">
                        {Number(p.is_active) ? <><button type="button" className="btn btn-quiet btn-sm" onClick={() => { setEditingId(p.platoon_id); setForm({ platoon_name: p.platoon_name, formation_name: p.formation_name || 'General', description: p.description || '' }); setPanelOpen(true); }}>Edit</button><button type="button" className="btn btn-danger btn-sm" onClick={() => remove(p)}>Archive</button></> : <button type="button" className="btn btn-secondary btn-sm" onClick={() => restore(p)}>Restore</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {panelOpen && (
          <aside className={`panel side-panel ${editingId ? 'is-editing' : ''}`} aria-label={editingId ? 'Edit platoon' : 'Add platoon'}>
            <div className="panel-head">
              <h2 className="title-3">{editingId ? 'Edit platoon' : 'Add platoon'}</h2>
              <button type="button" className="btn btn-quiet icon-btn" onClick={reset} aria-label="Close form"><Icon name="close" size={18} /></button>
            </div>
            <form className="panel-body" onSubmit={submit}>
              <div className="field">
                <label htmlFor="pn">Platoon name</label>
                <input id="pn" value={form.platoon_name} maxLength={50} required autoFocus onChange={(e) => setForm({ ...form, platoon_name: e.target.value })} placeholder="Alpha Platoon" />
              </div>
              <div className="field">
                <label htmlFor="pf">Formation / battalion</label>
                <input id="pf" value={form.formation_name || ''} maxLength={80} required onChange={(e) => setForm({ ...form, formation_name: e.target.value })} placeholder="Headquarters, Medics, 1st Battalion" />
              </div>
              <div className="field">
                <label htmlFor="pd">Description <span className="opt">(optional)</span></label>
                <input id="pd" value={form.description || ''} maxLength={150} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div className="page-actions">
                <button className="btn btn-primary" disabled={saving}>{saving ? 'Saving' : editingId ? 'Save changes' : 'Save platoon'}</button>
                <button type="button" className="btn btn-secondary" onClick={reset}>Cancel</button>
              </div>
            </form>
          </aside>
        )}
      </div>
      <ActionDialog dialog={actionDialog} onClose={() => setActionDialog(null)} />
    </div>
  );
}

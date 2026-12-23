import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { photoFileToDataUrl } from '../photoUtils.js';
import QRCode from './QRCode.jsx';
import IDCardModal from './IDCardModal.jsx';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';
import Pager from './Pager.jsx';
import SearchBox from './SearchBox.jsx';
import ActionDialog from './ActionDialog.jsx';
import { readCadetImportFile, importRowsHaveErrors } from '../officeImport.js';

const empty = {
  student_id: '', first_name: '', middle_name: '', last_name: '', suffix: '', course: '', year_level: '1',
  contact_no: '', address: '', email: '', facebook: '', photo_data: '', platoon_id: '',
};

export default function Cadets({ notify, handleError }) {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [platoons, setPlatoons] = useState([]);
  const [form, setForm] = useState(empty);
  const [panelOpen, setPanelOpen] = useState(false);
  const [photoPreview, setPhotoPreview] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const [platoonFilter, setPlatoonFilter] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [originalPlatoonId, setOriginalPlatoonId] = useState('');
  const [importPreview, setImportPreview] = useState([]);
  const [importBusy, setImportBusy] = useState(false);
  const [qrCadet, setQrCadet] = useState(null);
  const [cardCadet, setCardCadet] = useState(null);
  const [actionDialog, setActionDialog] = useState(null);
  const [page, setPage] = useState(1);
  const perPage = 10;

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (platoonFilter) params.set('platoon_id', platoonFilter);
    if (includeArchived) params.set('include_archived', '1');
    return api(`cadets.php?${params}`).then((r) => { setRows(r.data); setPage(1); setLoaded(true); }).catch(handleError);
  }, [q, platoonFilter, includeArchived, handleError]);

  useEffect(() => { api('platoons.php').then((r) => setPlatoons(r.data)).catch(handleError); }, [handleError]);
  useEffect(() => { const timer = setTimeout(load, 250); return () => clearTimeout(timer); }, [load]);

  const change = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  const reset = () => {
    setEditingId(null);
    setForm(empty);
    setPhotoPreview('');
    setPanelOpen(false);
  };
  const openAdd = () => { setEditingId(null); setForm(empty); setPhotoPreview(''); setPanelOpen(true); };

  async function choosePhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const photoData = await photoFileToDataUrl(file);
      setForm((current) => ({ ...current, photo_data: photoData }));
      setPhotoPreview(photoData);
    } catch (error) {
      event.target.value = '';
      handleError(error);
    }
  }

  function startEdit(cadet) {
    setEditingId(cadet.cadet_id);
    setOriginalPlatoonId(cadet.platoon_id ? String(cadet.platoon_id) : '');
    setForm({
      student_id: cadet.student_id,
      first_name: cadet.first_name,
      middle_name: cadet.middle_name || '',
      last_name: cadet.last_name,
      suffix: cadet.suffix || '',
      course: cadet.course,
      year_level: String(cadet.year_level),
      contact_no: cadet.contact_no || '',
      address: cadet.address || '',
      email: cadet.email || '',
      facebook: cadet.facebook || '',
      photo_data: '',
      platoon_id: cadet.platoon_id ? String(cadet.platoon_id) : '',
    });
    setPhotoPreview(cadet.photo_path || '');
    setPanelOpen(true);
  }

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const savedStudentId = form.student_id;
      const payload = { ...form };
      if (editingId && originalPlatoonId && String(form.platoon_id || '') !== originalPlatoonId) {
        notify('error', 'Platoon transfers are disabled. Assigned cadets cannot be moved to another platoon.');
        return;
      }
      const result = await api(editingId ? `cadets.php?id=${editingId}` : 'cadets.php', editingId ? 'PUT' : 'POST', payload);
      notify('success', result.message);
      reset();
      load();
      if (result.temporary_password) setActionDialog({ type: 'info', title: 'Cadet account created', message: 'Share these credentials privately. The cadet must change the temporary password after signing in.', details: `Username: ${savedStudentId}\nTemporary password: ${result.temporary_password}` });
      const refreshed = await api(`cadets.php?q=${encodeURIComponent(savedStudentId)}`);
      const savedCadet = (refreshed.data || []).find((cadet) => cadet.student_id === savedStudentId);
      if (savedCadet) setCardCadet(savedCadet);
    } catch (error) {
      handleError(error);
    } finally {
      setSaving(false);
    }
  }

  async function openQr(cadet) {
    try {
      const result = await api(`cadets.php?action=qr&id=${cadet.cadet_id}`);
      notify('success', result.message || 'Permanent QR code loaded. It has not been changed.');
      setQrCadet({ ...cadet, qr_code: result.qr_code });
    } catch (error) { handleError(error); }
  }

  function resetLogin(cadet) {
    const fullName = `${cadet.first_name} ${cadet.last_name}`;
    setActionDialog({ type: 'confirm', tone: 'danger', title: 'Reset cadet password',
      message: `Issue a new temporary password for ${fullName}? The current password will stop working.`,
      confirmLabel: 'Generate temporary password',
      onConfirm: async () => {
        try {
          const result = await api(`cadets.php?action=reset-login&id=${cadet.cadet_id}`, 'POST', {});
          notify('success', result.message);
          setActionDialog({ type: 'info', title: 'Temporary cadet credentials', message: 'Share these credentials privately. The cadet must change the temporary password after signing in.', details: `Username: ${cadet.student_id}\nTemporary password: ${result.temporary_password}` });
        } catch (error) { handleError(error); }
      },
    });
  }

  function remove(cadet) {
    setActionDialog({ type: 'prompt', tone: 'danger', title: 'Archive cadet',
      message: `Archive ${cadet.first_name} ${cadet.last_name}? Their login will be disabled, but historical attendance will be kept. Enter the archive reason for the audit history.`,
      inputLabel: 'Archive reason (at least 5 characters)', minLength: 5,
      onConfirm: async (reason) => {
        try {
          const result = await api(`cadets.php?id=${cadet.cadet_id}`, 'DELETE', { reason });
          notify('success', result.message);
          if (editingId === cadet.cadet_id) reset();
          load();
        } catch (error) { handleError(error); }
      },
    });
  }

  function restore(cadet) {
    setActionDialog({ type: 'confirm', title: 'Restore cadet',
      message: `Restore ${cadet.first_name} ${cadet.last_name} and reactivate the linked cadet login?`,
      confirmLabel: 'Restore cadet',
      onConfirm: async () => {
        try { const result = await api(`cadets.php?action=restore&id=${cadet.cadet_id}`, 'POST', {}); notify('success', result.message); load(); }
        catch (error) { handleError(error); }
      },
    });
  }

  function toggleAccount(cadet) {
    const next = !Number(cadet.is_active);
    setActionDialog({ type: 'confirm', tone: next ? 'default' : 'danger',
      title: next ? 'Activate cadet login' : 'Deactivate cadet login',
      message: `${next ? 'Activate' : 'Deactivate'} the login for ${cadet.first_name} ${cadet.last_name}?`,
      confirmLabel: next ? 'Activate login' : 'Deactivate login',
      onConfirm: async () => {
        try { const result = await api(`cadets.php?action=account-status&id=${cadet.cadet_id}`, 'POST', { is_active: next }); notify('success', result.message); load(); }
        catch (error) { handleError(error); }
      },
    });
  }

  async function chooseImport(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const rows = await readCadetImportFile(file, platoons);
      setImportPreview(rows);
      const badRows = rows.filter((row) => row._errors?.length);
      if (badRows.length) notify('error', `${badRows.length} row(s) need correction before import. Review the highlighted errors.`);
      else notify('success', `${rows.length} cadet row(s) ready for review.`);
    } catch (error) {
      handleError(error);
    }
  }

  function downloadCredentials(credentials) {
    const lines = ['ADSSU ROTC - TEMPORARY CADET LOGIN CREDENTIALS', 'Keep this file private. Give each cadet only their own credentials, then securely delete this file.', '', ...credentials.flatMap((c) => [`Student ID: ${c.student_id}`, `Username: ${c.username}`, `Temporary password: ${c.temporary_password}`, ''])];
    const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'ADSSU-ROTC-temporary-cadet-logins.txt'; document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function importCadets() {
    setImportBusy(true);
    try { const result = await api('cadets.php?action=bulk-import', 'POST', { rows: importPreview }); downloadCredentials(result.credentials || []); notify('success', `${result.created} cadet(s) imported. Securely distribute the temporary login text file and delete your local copy when done.`); setImportPreview([]); await load(); }
    catch (error) { handleError(error); }
    finally { setImportBusy(false); }
  }

  const visible = rows.slice((page - 1) * perPage, page * perPage);
  const filtered = Boolean(q.trim() || platoonFilter);
  const importErrors = importPreview.flatMap((row, index) => (row._errors || []).map((message) => ({ row: index + 2, studentId: row.student_id || 'Missing Student ID', message })));

  return (
    <div className="stack tac-view tac-cadets-view">
      <PageHead
        title="Cadets"
        actions={!panelOpen && <div className="page-actions"><a className="btn btn-quiet" href="./templates/ADSSU-ROTC-Cadet-Import-Template.xlsx" download>Excel template</a><a className="btn btn-quiet" href="./templates/ADSSU-ROTC-Cadet-Import-Template.docx" download>Word template</a><label className="btn btn-secondary"><Icon name="upload" size={17}/>Import Excel / Word<input type="file" accept=".xlsx,.docx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={chooseImport} hidden/></label><button type="button" className="btn btn-primary" onClick={openAdd}><Icon name="plus" size={18} />Add cadet</button></div>}
      >
        Register cadets, issue ID cards, and open each cadet’s QR code.
      </PageHead>

      {importPreview.length > 0 && <section className="panel"><div className="panel-head"><div><h2 className="title-3">Review Excel / Word import</h2><p className="caption-5">{importPreview.length} row(s) found. Required: Student ID, First Name, Last Name, Course, Year Level. Middle Initial is optional. Excel and Word tables are supported.</p></div><button className="btn btn-quiet" onClick={() => setImportPreview([])}>Cancel</button></div><div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Student ID</th><th>Name</th><th>Course</th><th>Year</th><th>Platoon</th><th>Validation</th></tr></thead><tbody>{importPreview.slice(0,8).map((r,i)=><tr key={`${r.student_id}-${i}`}><td data-label="Student ID">{r.student_id}</td><td data-label="Name">{r.last_name}, {r.first_name}{r.middle_name ? ` ${r.middle_name}` : ''}</td><td data-label="Course">{r.course}</td><td data-label="Year">{r.year_level || '—'}</td><td data-label="Platoon">{platoons.find((p) => String(p.platoon_id) === String(r.platoon_id))?.platoon_name || '—'}</td><td data-label="Validation">{r._errors?.length ? <span className="text-danger">{r._errors.join(' ')}</span> : <span className="tag">Ready</span>}</td></tr>)}</tbody></table></div>{importPreview.length > 8 && <p className="caption-5 muted">Showing first 8 rows of {importPreview.length}.</p>}{importErrors.length > 0 && <div className="notice notice-error" role="alert"><div><strong>{importErrors.length} import issue(s) must be corrected.</strong><ul className="import-error-list">{importErrors.map((item, index) => <li key={`${item.row}-${index}`}>Row {item.row} · {item.studentId}: {item.message}</li>)}</ul></div></div>}<div className="panel-body"><button className="btn btn-primary" onClick={importCadets} disabled={importBusy || importRowsHaveErrors(importPreview)}>{importBusy ? 'Importing…' : `Validate and import ${importPreview.length} cadets`}</button></div></section>}

      <div className={`split ${panelOpen ? '' : 'is-single'}`}>
        <section className="panel">
          <div className="toolbar">
            <SearchBox value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search by name or student ID" />
            <select aria-label="Filter by platoon" value={platoonFilter} onChange={(event) => setPlatoonFilter(event.target.value)}>
              <option value="">All platoons</option>
              {platoons.map((platoon) => <option key={platoon.platoon_id} value={platoon.platoon_id}>{platoon.platoon_name}</option>)}
            </select>
            <label className="check-inline"><input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)}/>Include archived</label>
          </div>
          <div className="table-wrap tac-table-wrap">
            <table className="tac-table">
              <thead><tr><th>Student ID</th><th>Name</th><th>Course and year</th><th>Platoon</th><th>Actions</th></tr></thead>
              <tbody>
                {loaded && visible.length === 0 && (
                  <tr><td colSpan="5">
                    {filtered
                      ? <Empty title="No cadets match this search">Check the spelling or clear the platoon filter.</Empty>
                      : <Empty title="No cadets registered yet" action={<button type="button" className="btn btn-primary btn-sm" onClick={openAdd}><Icon name="plus" size={16} />Add the first cadet</button>}>Each cadet uses their Student ID as username. A random temporary password is generated once and must be changed at first sign-in. Each cadet receives one permanent, unique QR code.</Empty>}
                  </td></tr>
                )}
                {visible.map((cadet) => (
                  <tr key={cadet.cadet_id} className={editingId === cadet.cadet_id ? 'is-editing' : ''}>
                    <td data-label="Student ID" data-card-wide className="mono-cell">{cadet.student_id}</td>
                    <td data-label="Name"><span className="primary">{cadet.last_name}, {cadet.first_name}{cadet.middle_name ? ` ${cadet.middle_name}` : ''}{cadet.suffix ? ` ${cadet.suffix}` : ''}</span>{cadet.contact_no && <span className="secondary mono">{cadet.contact_no}</span>}</td>
                    <td data-label="Course and year">{cadet.course}, year {cadet.year_level}</td>
                    <td data-label="Platoon" data-card-wide>{cadet.platoon_name ? <span className="tag">{cadet.platoon_name}</span> : <span className="muted">None</span>}</td>
                    <td data-label="Actions" data-card-wide><div className="row-actions">
                      <button type="button" className="btn btn-quiet btn-sm" onClick={() => openQr(cadet)}>View permanent QR</button>
                      <button type="button" className="btn btn-quiet btn-sm" onClick={() => setCardCadet(cadet)}>ID card</button>
                      {!Number(cadet.is_archived) && <button type="button" className="btn btn-quiet btn-sm" onClick={() => startEdit(cadet)}>Edit</button>}
                      {!Number(cadet.is_archived) && <button type="button" className="btn btn-quiet btn-sm" onClick={() => resetLogin(cadet)}>Reset login</button>}
                      {!Number(cadet.is_archived) && <button type="button" className="btn btn-quiet btn-sm" onClick={() => toggleAccount(cadet)}>{Number(cadet.is_active) ? 'Disable login' : 'Enable login'}</button>}
                      {Number(cadet.is_archived) ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => restore(cadet)}>Restore</button> : <button type="button" className="btn btn-danger btn-sm" onClick={() => remove(cadet)}>Archive</button>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} perPage={perPage} total={rows.length} onPage={setPage} />
        </section>

        {panelOpen && (
          <aside className={`panel side-panel ${editingId ? 'is-editing' : ''}`} aria-label={editingId ? 'Edit cadet' : 'Add cadet'}>
            <div className="panel-head">
              <div>
                <h2 className="title-3">{editingId ? 'Edit cadet' : 'Add cadet'}</h2>
                <p className="caption-5">These details appear on the cadet’s ROTC ID card.</p>
              </div>
              <button type="button" className="btn btn-quiet icon-btn" onClick={reset} aria-label="Close form"><Icon name="close" size={18} /></button>
            </div>
            <form className="panel-body" onSubmit={submit}>
              <div className="field">
                <label htmlFor="sid">Student ID</label>
                <input id="sid" name="student_id" value={form.student_id} onChange={change} readOnly={!!editingId} required autoFocus={!editingId} placeholder="2024-0013" />
                {!editingId && <p className="field-help">Student ID is the username. A random temporary password is generated and shown once after registration; the cadet must change it at first sign-in.</p>}
              </div>
              <div className="field-row">
                <div className="field"><label htmlFor="fn">First name</label><input id="fn" name="first_name" value={form.first_name} onChange={change} required autoFocus={!!editingId} /></div>
                <div className="field"><label htmlFor="mi">Middle initial</label><input id="mi" name="middle_name" value={form.middle_name} onChange={change} maxLength={80} placeholder="A." /></div>
              </div>
              <div className="field-row"><div className="field"><label htmlFor="ln">Last name</label><input id="ln" name="last_name" value={form.last_name} onChange={change} required /></div><div className="field"><label htmlFor="suffix">Suffix</label><input id="suffix" name="suffix" value={form.suffix} onChange={change} maxLength={20} placeholder="Jr., III" /></div></div>
              <div className="field-row">
                <div className="field"><label htmlFor="co">Course</label><input id="co" name="course" value={form.course} onChange={change} required placeholder="BSIT" /></div>
                <div className="field"><label htmlFor="yl">Year level</label>
                  <select id="yl" name="year_level" value={form.year_level} onChange={change}>{[1, 2, 3, 4, 5, 6].map((year) => <option key={year} value={year}>{year}</option>)}</select>
                </div>
              </div>
              <div className="field"><label htmlFor="ct">Contact number</label><input id="ct" name="contact_no" type="tel" value={form.contact_no} onChange={change} placeholder="09XX XXX XXXX" /><p className="field-help">Printed on the back of the ID in case it is lost.</p></div>
              <div className="field"><label htmlFor="address">Address</label><input id="address" name="address" value={form.address} onChange={change} autoComplete="off" /></div>
              <div className="field"><label htmlFor="email">Email</label><input id="email" type="email" name="email" value={form.email} onChange={change} placeholder="name@example.com" /></div>
              <div className="field"><label htmlFor="facebook">Facebook <span className="opt">(optional)</span></label><input id="facebook" name="facebook" value={form.facebook} onChange={change} placeholder="Profile name or link" /></div>
              <div className="field">
                <label htmlFor="cadet-photo">ID photo</label>
                <input id="cadet-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} />
                <p className="field-help">Any size works. The photo is cropped to a square around its center, so use a clear photo of the face looking straight ahead.</p>
                {photoPreview && <div className="photo-preview"><img src={photoPreview} alt="Cadet photo preview" /><span className="caption-5">{form.photo_data ? 'New photo selected' : 'Current saved photo'}</span></div>}
              </div>
              <div className="field"><label htmlFor="pl">Platoon assignment · Admin / S1 only</label>
                <select id="pl" name="platoon_id" value={form.platoon_id} onChange={change} disabled={Boolean(editingId && originalPlatoonId)}>
                  <option value="">No platoon yet</option>
                  {platoons.map((platoon) => <option key={platoon.platoon_id} value={platoon.platoon_id}>{platoon.platoon_name}</option>)}
                </select>
                {editingId && originalPlatoonId
                  ? <p className="field-help">This cadet already has an official platoon assignment. Only Admin / S1 may make the initial assignment; transfers and unassignment are not allowed.</p>
                  : <p className="field-help">Only Admin / S1 can assign an unassigned cadet. Once assigned, the platoon is locked and cannot be transferred.</p>}
              </div>
              <div className="page-actions">
                <button className="btn btn-primary" disabled={saving}>{saving ? 'Saving' : editingId ? 'Save changes' : 'Save cadet'}</button>
                <button type="button" className="btn btn-secondary" onClick={reset}>Cancel</button>
              </div>
            </form>
          </aside>
        )}
      </div>

      {qrCadet && (
        <div className="modal-backdrop" onClick={() => setQrCadet(null)}>
          <div className="panel modal" role="dialog" aria-modal="true" aria-label={`QR code for ${qrCadet.first_name} ${qrCadet.last_name}`} onClick={(event) => event.stopPropagation()}>
            <h2 className="title-2">{qrCadet.first_name} {qrCadet.last_name}</h2>
            <p className="muted"><span className="mono">{qrCadet.student_id}</span>, {qrCadet.platoon_name || 'no platoon'}</p>
            <p className="field-help">This unique QR code is permanently assigned to this cadet. Opening or reprinting it does not change the code.</p><QRCode value={qrCadet.qr_code} label={qrCadet.student_id} displayLabel={`ADSSU-ROTC · ${qrCadet.first_name} ${qrCadet.last_name}`} />
            <button type="button" className="btn btn-primary btn-block" autoFocus onClick={() => setQrCadet(null)}>Close</button>
          </div>
        </div>
      )}
      {cardCadet && <IDCardModal adminMode cadet={cardCadet} onClose={() => setCardCadet(null)} onCadetUpdated={() => { load(); }} />}
      <ActionDialog dialog={actionDialog} onClose={() => setActionDialog(null)} />
    </div>
  );
}

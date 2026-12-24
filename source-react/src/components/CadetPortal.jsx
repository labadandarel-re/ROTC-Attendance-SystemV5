import { useCallback, useEffect, useState } from 'react';
import { api, formatDate, formatTime, formatDateTime } from '../api.js';
import { photoFileToDataUrl } from '../photoUtils.js';
import QRCode from './QRCode.jsx';
import IDCardModal from './IDCardModal.jsx';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Status from './Status.jsx';
import Empty from './Empty.jsx';
import { CadetAnnouncements } from './Announcements.jsx';
import CorrectionRequests from './CorrectionRequests.jsx';
import EarlyDepartureRequests from './EarlyDepartureRequests.jsx';
import PhilippineClock from './PhilippineClock.jsx';
import TacticalCard from './TacticalCard.jsx';

function getCadetPhotoUrl(cadet) {
  if (!cadet?.photo_path || !Number(cadet?.cadet_id)) return '';
  const useApiProxy = import.meta.env.DEV || import.meta.env.VITE_ROTC_MEDIA_PROXY === 'true';
  const endpoint = useApiProxy
    ? new URL('/api/cadet-photo.php', window.location.origin)
    : new URL('api/cadet-photo.php', new URL('./', window.location.href));
  endpoint.searchParams.set('id', String(cadet.cadet_id));
  return endpoint.href;
}

export default function CadetPortal({ view, notify, handleError, goto }) {
  const [data, setData] = useState(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const [savingDetails, setSavingDetails] = useState(false);
  const [profileForm, setProfileForm] = useState({ contact_no: '', address: '', email: '', facebook: '', photo_data: '' });
  const [photoPreview, setPhotoPreview] = useState('');
  const [showIdCard, setShowIdCard] = useState(false);
  const [announcements, setAnnouncements] = useState([]);
  const [openedAnnouncement, setOpenedAnnouncement] = useState(null);

  async function loadData() {
    const result = await api('my.php');
    setData(result);
    setProfileForm({
      contact_no: result.cadet.contact_no || '',
      address: result.cadet.address || '',
      email: result.cadet.email || '',
      facebook: result.cadet.facebook || '',
      photo_data: '',
    });
    setPhotoPreview(getCadetPhotoUrl(result.cadet));
  }

  useEffect(() => { loadData().catch(handleError); }, [handleError]);

  const loadAnnouncements = useCallback(() => api('announcements.php').then((result) => setAnnouncements(result.data || [])).catch(handleError), [handleError]);
  useEffect(() => {
    loadAnnouncements();
    const interval = window.setInterval(loadAnnouncements, 45000);
    return () => window.clearInterval(interval);
  }, [loadAnnouncements]);

  async function openAnnouncement(item) {
    setOpenedAnnouncement(item);
    if (!Number(item.is_read)) {
      try {
        await api(`announcements.php?action=read&id=${item.announcement_id}`, 'POST', {});
        setAnnouncements((current) => current.map((announcement) => announcement.announcement_id === item.announcement_id ? { ...announcement, is_read: 1 } : announcement));
      } catch (error) { handleError(error); }
    }
  }

  if (!data) {
    return (
      <div className="stack tac-view tac-cadet-portal" aria-busy="true" aria-label="Loading your information">
        <div className="skeleton sk-stats" />
        <div className="skeleton sk-panel" />
      </div>
    );
  }

  const { cadet, schedules, summary } = data;


  const recorded = schedules.filter((schedule) => schedule.status);
  const attendanceProgress = schedules.find((schedule) => schedule.first_in_at && !schedule.last_out_at)
    || schedules.find((schedule) => schedule.first_in_at) || null;
  const total = summary.Present + summary.Late + summary.Absent + (summary.Excused || 0);

  const changeProfile = (event) => setProfileForm((current) => ({ ...current, [event.target.name]: event.target.value }));

  async function choosePhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const photoData = await photoFileToDataUrl(file);
      setProfileForm((current) => ({ ...current, photo_data: photoData }));
      setPhotoPreview(photoData);
    } catch (error) {
      event.target.value = '';
      handleError(error);
    }
  }

  async function saveProfile(event) {
    event.preventDefault();
    setSavingDetails(true);
    try {
      const { photo_data: photoData, ...details } = profileForm;
      const result = await api('my.php', 'PUT', { ...details, photo_data: '' });
      if (photoData) {
        const uploadResult = await api('photo.php', 'POST', { photo_data: photoData });
        if (!uploadResult?.file_verified || !uploadResult?.cadet?.photo_path) {
          throw new Error(uploadResult?.message || 'The server could not verify the saved ID photo. Please try again.');
        }
      }
      const refreshed = await api('my.php');
      if (photoData && !refreshed?.cadet?.photo_path) {
        throw new Error('Your details were saved, but the server did not return a saved ID photo. Please try again.');
      }
      setData(refreshed);
      setProfileForm({
        contact_no: refreshed.cadet.contact_no || '',
        address: refreshed.cadet.address || '',
        email: refreshed.cadet.email || '',
        facebook: refreshed.cadet.facebook || '',
        photo_data: '',
      });
      setPhotoPreview(getCadetPhotoUrl(refreshed.cadet));
      notify('success', photoData ? 'Your details and ID photo were saved.' : (result.message || 'Your ID details were updated.'));
      setEditingDetails(false);
      setShowIdCard(true);
    } catch (error) {
      handleError(error);
    } finally {
      setSavingDetails(false);
    }
  }

  const resetProfileForm = () => {
    setEditingDetails(false);
    setProfileForm({ contact_no: cadet.contact_no || '', address: cadet.address || '', email: cadet.email || '', facebook: cadet.facebook || '', photo_data: '' });
    setPhotoPreview(getCadetPhotoUrl(cadet));
  };

  if (view === 'profile') {
    const stats = [['Present', summary.Present], ['Late', summary.Late], ['Absent', summary.Absent], ['Excused', summary.Excused || 0]];
    return (
      <div className="stack tac-view tac-cadet-portal">
        <TacticalCard as="section" className="tac-portal-heading">
        <PageHead
          title={`${cadet.first_name} ${cadet.last_name}`}
          actions={<div className="page-actions cadet-dashboard-actions"><PhilippineClock/><button type="button" className="btn btn-primary" onClick={() => setShowIdCard(true)}><Icon name="idCard" size={18} />Open ID card</button></div>}
        >
          Your personal ROTC dashboard, attendance record, and unit updates.
        </PageHead>
        </TacticalCard>
        {Number(summary.unread_announcements || 0) > 0 && <div className="notice notice-info"><Icon name="mail"/><div><strong>{summary.unread_announcements} new announcement{Number(summary.unread_announcements) === 1 ? '' : 's'}</strong><p>Read the latest information from Admin / S1 Personnel.</p></div></div>}

        <dl className="stats tac-kpi-grid" style={{ '--cols': 4 }}>
          {stats.map(([label, value]) => (
            <div className="stat" key={label}>
              <dt className="stat-label body-6">{label}</dt>
              <dd className="stat-value">{value}</dd>
            </div>
          ))}
        </dl>

        {attendanceProgress && (() => {
          const earlyStatus = String(attendanceProgress.early_departure_status || '').toLowerCase();
          const hasOut = Boolean(attendanceProgress.last_out_at);
          return <section className="panel cadet-attendance-progress">
            <div className="panel-head">
              <div><h2 className="title-3">Latest attendance progress</h2><p className="caption-5">{attendanceProgress.activity_name} · {formatDate(attendanceProgress.training_date)}</p></div>
              {earlyStatus === 'approved' ? <span className="tag tag-present">Early departure approved</span> : earlyStatus === 'pending' ? <span className="tag tag-warning">Explanation pending</span> : null}
            </div>
            <div className="panel-body">
              <div className="attendance-progress-grid">
                <div><span className="caption-5 muted">Time In</span><strong>{formatDateTime(attendanceProgress.first_in_at)}</strong><span className="tag tag-present">Recorded</span></div>
                <div><span className="caption-5 muted">Time Out</span><strong>{hasOut ? formatDateTime(attendanceProgress.last_out_at) : 'Not recorded'}</strong><span className={hasOut ? 'tag tag-present' : 'tag tag-warning'}>{hasOut ? 'Recorded' : earlyStatus === 'approved' ? 'Excused early departure' : 'Pending'}</span></div>
              </div>
              {!hasOut && earlyStatus !== 'approved' && <div className="page-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => goto?.('early-departure')}>
                  <Icon name="clipboard" size={16}/>{earlyStatus === 'pending' ? 'View explanation status' : 'Explain missing Time Out'}
                </button>
              </div>}
              <p className="field-help">An approved early-departure explanation preserves the original Time In and does not create a Time Out.</p>
            </div>
          </section>;
        })()}

        <section className="panel">
          <div className="panel-head"><div><h2 className="title-3">Unit announcements</h2><p className="caption-5">Updates from Admin / S1 for your account or platoon. New notices refresh automatically.</p></div><button type="button" className="btn btn-secondary btn-sm" onClick={() => goto?.('announcements')}>View all</button></div>
          {announcements.length === 0 ? <div className="panel-body"><p className="muted">No current announcements. New unit notices will appear here.</p></div> : <div className="announcement-preview-list">{announcements.slice(0, 3).map((item) => {
            const priority = String(item.priority || 'normal').toLowerCase();
            return <button type="button" key={item.announcement_id} className={`announcement-preview ${Number(item.is_read) ? '' : 'is-unread'} ${priority === 'urgent' ? 'is-urgent' : ''}`} onClick={() => openAnnouncement(item)}>
              {priority !== 'normal' && <span className={`priority priority-${priority}`}>{priority === 'urgent' ? 'URGENT' : item.priority}</span>}
              <span className="announcement-preview-content"><strong>{item.title}</strong><small>{item.message}</small><small className="muted">{item.audience_label} · {formatDateTime(item.publish_at || item.created_at)}</small></span>
              <span className="announcement-read-state">{Number(item.is_read) ? 'Read' : 'New'}</span>
            </button>;
          })}</div>}
        </section>

        <div className="split">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2 className="title-3">Cadet information</h2>
                <p className="caption-5">{total} attendance records so far.</p>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => (editingDetails ? resetProfileForm() : setEditingDetails(true))}>
                <Icon name={editingDetails ? 'close' : 'edit'} size={16} />{editingDetails ? 'Close editor' : 'Edit ID details'}
              </button>
            </div>
            <div className="panel-body">
              <dl className="facts">
                <dt>Student ID</dt><dd className="mono">{cadet.student_id}</dd>
                <dt>Course and year</dt><dd>{cadet.course}, year {cadet.year_level}</dd>
                <dt>Platoon</dt><dd>{cadet.platoon_name ? <span className="tag">{cadet.platoon_name}</span> : 'Not assigned yet'}</dd>
                <dt>Attendance percentage</dt><dd>{summary.attendance_percentage === null ? 'No verified sessions yet' : `${summary.attendance_percentage}%`}</dd>
                <dt>Contact number</dt><dd className="mono">{cadet.contact_no || 'Not provided'}</dd>
                <dt>Address</dt><dd>{cadet.address || 'Not provided'}</dd>
                <dt>Email</dt><dd>{cadet.email || 'Not provided'}</dd>
                <dt>Facebook</dt><dd>{cadet.facebook || 'Not provided'}</dd>
              </dl>
              {editingDetails && (
                <form className="self-edit" onSubmit={saveProfile}>
                  <h3 className="title-3">Update details for your ROTC ID</h3>
                  <div className="field"><label htmlFor="my-contact">Contact number</label><input id="my-contact" name="contact_no" type="tel" value={profileForm.contact_no} onChange={changeProfile} required autoFocus /></div>
                  <div className="field"><label htmlFor="my-address">Address</label><input id="my-address" name="address" value={profileForm.address} onChange={changeProfile} required /></div>
                  <div className="field"><label htmlFor="my-email">Email</label><input id="my-email" type="email" name="email" value={profileForm.email} onChange={changeProfile} required /></div>
                  <div className="field"><label htmlFor="my-facebook">Facebook <span className="opt">(optional)</span></label><input id="my-facebook" name="facebook" value={profileForm.facebook} onChange={changeProfile} /></div>
                  <div className="field">
                    <label htmlFor="my-photo">ID photo</label>
                    <input id="my-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} />
                    <p className="field-help">Any size works. The photo is cropped to a square around its center, so use a clear photo of your face looking straight ahead.</p>
                    {photoPreview && <div className="photo-preview"><img src={photoPreview} alt="Your photo preview" /><span className="caption-5">{profileForm.photo_data ? 'New photo selected' : 'Current saved photo'}</span></div>}
                  </div>
                  <div className="page-actions">
                    <button type="submit" className="btn btn-primary" disabled={savingDetails}>{savingDetails ? 'Saving' : 'Save ID details'}</button>
                    <button type="button" className="btn btn-secondary" onClick={resetProfileForm}>Cancel</button>
                  </div>
                </form>
              )}
            </div>
          </section>

          <TacticalCard as="section" className="panel tac-qr-pass">
            <div className="panel-head"><div><h2 className="title-3">Permanent QR pass</h2><p className="caption-5">Show this permanent credential to authorized personnel at training.</p></div><span className="tac-badge tac-badge-ok">Permanent</span></div>
            <div className="panel-body">
              {cadet.qr_code ? <QRCode value={cadet.qr_code} label={cadet.student_id} displayLabel={`ADSSU-ROTC- ${cadet.first_name} ${cadet.last_name}`} size={240} /> : <p className="muted">Your permanent QR code is unavailable. Please contact Admin / S1. No replacement token was generated.</p>}
              <p className="field-help">This QR code is unique to your cadet record and permanent. Signing in, opening this page, or reprinting your ID card will not change it.</p>
            </div>
          </TacticalCard>
        </div>

        {openedAnnouncement && (() => {
          const priority = String(openedAnnouncement.priority || 'normal').toLowerCase();
          return <div className="modal-backdrop" role="presentation" onClick={() => setOpenedAnnouncement(null)}><section className={`panel modal ${priority === 'urgent' ? 'announcement-urgent-modal' : ''}`} role="dialog" aria-modal="true" aria-labelledby="cadet-dashboard-announcement-title" onClick={(event) => event.stopPropagation()}>
            <div className="panel-head"><div>{priority !== 'normal' && <span className={`priority priority-${priority}`}>{priority === 'urgent' ? 'URGENT' : openedAnnouncement.priority}</span>}<h2 id="cadet-dashboard-announcement-title" className="title-2" style={{ marginTop: 8 }}>{openedAnnouncement.title}</h2></div><button type="button" className="btn btn-quiet icon-btn" onClick={() => setOpenedAnnouncement(null)} aria-label="Close announcement"><Icon name="close"/></button></div>
            <div className="panel-body"><p className="announcement-message">{openedAnnouncement.message}</p><p className="caption-5 muted" style={{ marginTop: 20 }}>Admin / S1 Personnel · {formatDateTime(openedAnnouncement.publish_at || openedAnnouncement.created_at)}</p></div>
          </section></div>;
        })()}
        {showIdCard && <IDCardModal
          cadet={cadet}
          onClose={() => setShowIdCard(false)}
          onCadetUpdated={(updatedCadet) => {
            setData((current) => current ? { ...current, cadet: { ...current.cadet, ...updatedCadet, qr_code: current.cadet.qr_code } } : current);
            setProfileForm((current) => ({ ...current, contact_no: updatedCadet.contact_no || '', address: updatedCadet.address || '', email: updatedCadet.email || '', facebook: updatedCadet.facebook || '', photo_data: '' }));
            setPhotoPreview(getCadetPhotoUrl(updatedCadet));
          }}
        />}
      </div>
    );
  }

  if (view === 'schedule') {
    return (
      <div className="stack tac-view tac-cadet-schedule">
        <PageHead title="Training schedule">Every planned training date and how you were recorded.</PageHead>
        <section className="panel">
          <div className="table-wrap tac-table-wrap">
            <table className="tac-table">
              <thead><tr><th>Date</th><th>Activity</th><th>Time</th><th>Location</th><th>For</th><th>My status</th></tr></thead>
              <tbody>
                {schedules.length === 0 && <tr><td colSpan="6"><Empty title="No training dates yet">Your administrator has not planned any training yet.</Empty></td></tr>}
                {schedules.map((schedule) => (
                  <tr key={schedule.schedule_id}>
                    <td data-label="Date" data-card-wide className="mono-cell">{formatDate(schedule.training_date)}</td>
                    <td data-label="Activity">{schedule.activity_name}</td>
                    <td data-label="Time" className="mono-cell">{formatTime(schedule.start_time)} to {formatTime(schedule.end_time)}</td>
                    <td data-label="Location">{schedule.location || <span className="muted">Not set</span>}</td>
                    <td data-label="For"><span className="tag">{schedule.platoon_name_at_session || 'All active cadets'}</span></td>
                    <td data-label="My status" data-card-wide><Status value={schedule.status} emptyLabel="No record" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  }

  if (view === 'announcements') return <CadetAnnouncements notify={notify} handleError={handleError} />;
  if (view === 'corrections') return <CorrectionRequests role="cadet" notify={notify} handleError={handleError} schedules={schedules} />;
  if (view === 'early-departure') return <EarlyDepartureRequests role="cadet" notify={notify} handleError={handleError} />;

  return (
    <div className="stack tac-view tac-cadet-attendance">
      <PageHead title="My attendance">Your recorded status and scan times for each training date.</PageHead>
      <section className="panel">
        <div className="tally">
          {[['Present', summary.Present], ['Late', summary.Late], ['Absent', summary.Absent], ['Excused', summary.Excused || 0]].map(([label, value]) => (
            <span key={label} className="status-line"><Status value={label} /> <span className="mono body-5">{value}</span></span>
          ))}
        </div>
        <div className="table-wrap tac-table-wrap">
          <table className="tac-table">
            <thead><tr><th>Date</th><th>Activity</th><th>Status</th><th>First record</th><th>IN and OUT</th></tr></thead>
            <tbody>
              {recorded.length === 0 && <tr><td colSpan="5"><Empty title="No attendance recorded yet">Your records appear here after your QR code is scanned at training.</Empty></td></tr>}
              {recorded.map((schedule) => (
                <tr key={schedule.schedule_id}>
                  <td data-label="Date" data-card-wide className="mono-cell">{formatDate(schedule.training_date)}</td>
                  <td data-label="Activity">{schedule.activity_name}</td>
                  <td data-label="Status"><Status value={schedule.status} /></td>
                  <td data-label="First record" className="mono-cell">{formatDateTime(schedule.time_recorded)}</td>
                  <td data-label="IN and OUT" data-card-wide>
                    <span className="secondary mono" style={{ marginTop: 0 }}>IN {schedule.last_in_at ? formatDateTime(schedule.last_in_at) : 'none'}</span>
                    <span className="secondary mono">OUT {schedule.last_out_at ? formatDateTime(schedule.last_out_at) : 'none'}</span>
                    <span className="secondary">{Number(schedule.event_count || 0)} events</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

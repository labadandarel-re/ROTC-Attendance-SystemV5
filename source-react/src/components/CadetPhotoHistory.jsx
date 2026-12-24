import { useEffect, useState } from 'react';
import { api, apiUrl, downloadApiFile } from '../api.js';
import Icon from './Icon.jsx';

function formatSavedAt(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || 'Unknown date');
  return new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Manila',
  }).format(date);
}

function extension(contentType) {
  return contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/png' ? 'png' : 'webp';
}

export default function CadetPhotoHistory({ cadet, onRestored }) {
  const [photos, setPhotos] = useState([]);
  const [previews, setPreviews] = useState({});
  const [loading, setLoading] = useState(true);
  const [restoring, setRestoring] = useState(false);
  const [confirmVersion, setConfirmVersion] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [truncated, setTruncated] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api('photo.php?action=history&id=' + encodeURIComponent(cadet.cadet_id))
      .then((result) => {
        if (!active) return;
        setPhotos(Array.isArray(result.photos) ? result.photos : []);
        setTruncated(Boolean(result.truncated));
      })
      .catch((reason) => {
        if (active) setError(reason.message || 'Could not load this cadet photo history.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [cadet.cadet_id]);

  useEffect(() => {
    let active = true;
    const objectUrls = [];
    const current = photos.slice(0, 20);
    if (!current.length) {
      setPreviews({});
      return () => {};
    }
    Promise.all(current.map(async (photo) => {
      try {
        const response = await fetch(apiUrl('photo.php?action=version&version=' + encodeURIComponent(photo.version_id)), {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!response.ok) return null;
        const blob = await response.blob();
        if (!blob.type.startsWith('image/')) return null;
        const objectUrl = URL.createObjectURL(blob);
        objectUrls.push(objectUrl);
        return [String(photo.version_id), objectUrl];
      } catch {
        return null;
      }
    })).then((items) => {
      if (active) setPreviews(Object.fromEntries(items.filter(Boolean)));
    });
    return () => {
      active = false;
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [photos]);

  async function downloadVersion(photo) {
    setError('');
    try {
      const fileName = 'ROTC-' + photo.student_id + '-' + photo.cadet_name + '-photo-v' + photo.version_id + '.' + extension(photo.content_type);
      await downloadApiFile('photo.php?action=download-version&version=' + encodeURIComponent(photo.version_id), fileName);
    } catch (reason) {
      setError(reason.message || 'Could not download this photo version.');
    }
  }

  async function downloadCurrentPhoto() {
    setError('');
    try {
      const response = await fetch(apiUrl('cadet-photo.php?id=' + encodeURIComponent(cadet.cadet_id)), {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) {
        let detail = '';
        try { detail = (await response.clone().json())?.message || ''; } catch { /* Report the HTTP status below. */ }
        throw new Error(detail || 'Could not download the current ID photo (HTTP ' + response.status + ').');
      }
      const blob = await response.blob();
      if (!blob.type.startsWith('image/')) throw new Error('The current ID photo endpoint did not return an image.');
      const ext = extension(blob.type.split(';')[0].toLowerCase());
      const sid = String(cadet.student_id || 'CADET').replace(/[^A-Za-z0-9_-]+/g, '_');
      const name = String([cadet.first_name, cadet.last_name].filter(Boolean).join(' ') || 'UNKNOWN').normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '_');
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = 'ROTC-' + sid + '-' + name + '-cadet-' + cadet.cadet_id + '-current.' + ext;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
      setMessage('Current ID photo download started.');
    } catch (reason) {
      setError(reason.message || 'Could not download the current ID photo.');
    }
  }

  async function downloadArchive() {
    setError('');
    try {
      await downloadApiFile('photo.php?action=export-all', 'ADSSU-ROTC-Cadet-Photos.zip');
      setMessage('Photo archive download started. Each file is named with the cadet Student ID and name.');
    } catch (reason) {
      setError(reason.message || 'Could not create the photo archive.');
    }
  }

  async function restoreVersion(photo) {
    setRestoring(true);
    setError('');
    setMessage('');
    try {
      const result = await api('photo.php', 'POST', {
        action: 'restore',
        cadet_id: cadet.cadet_id,
        version_id: photo.version_id,
      });
      setConfirmVersion(null);
      setMessage(result.message || 'Photo restored successfully.');
      onRestored?.(result);
      const refreshed = await api('photo.php?action=history&id=' + encodeURIComponent(cadet.cadet_id));
      setPhotos(Array.isArray(refreshed.photos) ? refreshed.photos : []);
    } catch (reason) {
      setError(reason.message || 'Could not restore this photo version.');
    } finally {
      setRestoring(false);
    }
  }

  return (
    <section className="cadet-photo-history" aria-labelledby="cadet-photo-history-title">
      <div className="cadet-photo-history-head">
        <div>
          <h3 id="cadet-photo-history-title">Saved photo history</h3>
          <p>Each version is labeled with this cadet’s Student ID and full name. Download the current photo or export all current and archived cadet photos in one ZIP file.</p>
        </div>
        <div className="cadet-photo-history-head-actions">
          {cadet.photo_path && <button type="button" className="btn btn-quiet btn-sm" onClick={downloadCurrentPhoto} disabled={loading}>
            <Icon name="download" size={15} />Download current photo
          </button>}
          <button type="button" className="btn btn-secondary btn-sm" onClick={downloadArchive} disabled={loading}>
            <Icon name="download" size={15} />Download all photos
          </button>
        </div>
      </div>
      {loading && <p className="field-help" role="status">Loading saved photo versions…</p>}
      {error && <p className="id-photo-feedback is-error" role="alert">{error}</p>}
      {message && <p className="id-photo-feedback is-success" role="status">{message}</p>}
      {!loading && !error && !photos.length && <p className="field-help">No previous photo versions are saved for this cadet yet. New uploads will be archived automatically.</p>}
      {truncated && <p className="field-help">Only the newest 100 photo versions are shown here.</p>}
      {photos.length > 0 && (
        <div className="cadet-photo-history-list">
          {photos.slice(0, 20).map((photo) => (
            <article className="cadet-photo-history-item" key={photo.version_id}>
              <div className="cadet-photo-history-thumb">
                {previews[photo.version_id]
                  ? <img src={previews[photo.version_id]} alt={'Saved photo version for ' + photo.cadet_name} />
                  : <span><Icon name="image" size={20} />Preview</span>}
              </div>
              <div className="cadet-photo-history-info">
                <strong>{photo.cadet_name}</strong>
                <span className="mono">{photo.student_id} · Cadet ID {photo.cadet_id}</span>
                <small>{formatSavedAt(photo.saved_at)} · {Math.max(1, Math.round(Number(photo.byte_size) / 1024))} KB</small>
                {photo.is_current && <span className="tag">Current photo</span>}
                <div className="cadet-photo-history-actions">
                  <button type="button" className="btn btn-quiet btn-sm" onClick={() => downloadVersion(photo)}>
                    <Icon name="download" size={14} />Save file
                  </button>
                  {!photo.is_current && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmVersion(photo.version_id)} disabled={restoring}>
                    Restore this photo
                  </button>}
                </div>
                {confirmVersion === photo.version_id && (
                  <div className="cadet-photo-restore-confirm" role="group" aria-label="Confirm photo restore">
                    <span>Replace the current ID photo with this saved version?</span>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => restoreVersion(photo)} disabled={restoring}>
                      {restoring ? 'Restoring…' : 'Confirm restore'}
                    </button>
                    <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirmVersion(null)} disabled={restoring}>Cancel</button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {photos.length > 20 && <p className="field-help">Showing the newest 20 versions. Use the individual download buttons or the archive download to save all stored versions.</p>}
    </section>
  );
}

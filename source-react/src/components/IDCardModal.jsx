import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { photoFileToDataUrl } from '../photoUtils.js';
import { makeQR } from '../qr.js';
import { normalizeFacebookUrl } from '../facebookProfile.js';
import Icon from './Icon.jsx';
import ActionDialog from './ActionDialog.jsx';
import CadetPhotoHistory from './CadetPhotoHistory.jsx';
import idStencilFontUrl from '../assets/fonts/StardosStencil-Regular.ttf?url';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

function blobToDataUri(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not prepare an image for the Word ID card.'));
    reader.readAsDataURL(blob);
  });
}

async function imageUrlToDataUri(url) {
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Could not load an image needed for the Word ID card.');
  return blobToDataUri(await response.blob());
}

function svgToPngDataUri(markup) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error('Could not prepare the QR image for Word.'));
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 640;
      const context = canvas.getContext('2d');
      if (!context) return reject(new Error('This browser cannot prepare the QR image.'));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 640, 640);
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 0, 0, 640, 640);
      resolve(canvas.toDataURL('image/png'));
    };
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  });
}

function qrMarkup(value, className = '') {
  if (!value) throw new Error('A current cadet attendance QR token is required. Ask Admin / S1 to issue one.');
  const modules = makeQR(value);
  const quiet = 4;
  const total = modules.length + quiet * 2;
  const squares = [];
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) squares.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
  }));
  return `<svg class="${className}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Cadet attendance QR code"><rect width="${total}" height="${total}" fill="#fff"/><path d="${squares.join('')}" fill="#111"/></svg>`;
}

function getUrls(cadet) {
  // During `npm run dev` Vite proxies /rotc/* to Apache (see vite.config.js),
  // so photos and the logo load from the same origin. In the XAMPP build the
  // page itself lives in the rotc folder.
  const appBase = import.meta.env.DEV
    ? new URL('/rotc/', window.location.origin)
    : new URL('./', window.location.href);
  const photoUrl = cadet.photo_path && Number(cadet.cadet_id) > 0
    ? new URL(import.meta.env.DEV || import.meta.env.VITE_ROTC_MEDIA_PROXY === 'true' ? '/api/cadet-photo.php' : 'api/cadet-photo.php', import.meta.env.DEV || import.meta.env.VITE_ROTC_MEDIA_PROXY === 'true' ? window.location.origin : appBase).href + `?id=${encodeURIComponent(cadet.cadet_id)}`
    : '';
  const logoUrl = new URL('adssu-rotc-logo.webp', appBase).href;
  return { photoUrl, logoUrl };
}

async function confirmPhotoLoads(url) {
  if (!url) throw new Error('The saved photo URL is missing.');
  const separator = url.includes('?') ? '&' : '?';
  const response = await fetch(`${url}${separator}verify=${Date.now()}`, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
  });
  if (!response.ok) {
    let detail = '';
    try {
      const payload = await response.clone().json();
      detail = payload?.message || '';
    } catch { /* The endpoint may return a server-generated HTML error page. */ }
    throw new Error(detail || `The photo endpoint returned HTTP ${response.status}. Check the saved file and your login permission.`);
  }
  const contentType = (response.headers.get('Content-Type') || '').split(';')[0].toLowerCase();
  if (!contentType.startsWith('image/')) {
    let detail = '';
    try {
      const payload = await response.clone().json();
      detail = payload?.message || '';
    } catch { /* Report the actual response type below. */ }
    throw new Error(detail || `The photo endpoint returned ${contentType || 'an unknown content type'}, not an image.`);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = objectUrl;
    if (typeof image.decode === 'function') await image.decode();
    else await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('The downloaded photo is not a valid browser image.'));
    });
    return true;
  } catch {
    throw new Error('The server returned the photo file, but the browser could not decode it. Please choose a valid JPG, PNG, or WEBP image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function makePrintDocument(cadet) {
  const { photoUrl, logoUrl } = getUrls(cadet);
  const fullName = `${cadet.first_name || ''} ${cadet.last_name || ''}`.trim();
  const qrLabel = `ADSSU-ROTC- ${fullName}`;
  const studentId = escapeHtml(cadet.student_id || '');
  if (!cadet.qr_code) throw new Error('A permanent cadet QR code is not available.');
  const qrValue = escapeHtml(cadet.qr_code);
  const photoTag = `<img src="${escapeHtml(photoUrl)}" alt="square-cropped cadet ID photo">`;
  const logoTag = `<img src="${escapeHtml(logoUrl)}" alt="ADSSU ROTC seal">`;
  const contactRows = [
    ['Contact Number', cadet.contact_no],
    ['Address', cadet.address],
    ['Email', cadet.email],
  ].map(([label, value], index) => `<div class="detail-row ${index === 1 ? 'address-row' : ''}"><span>${label}</span><strong>${escapeHtml(value || 'Not provided')}</strong></div>`).join('');
  const facebookUrl = normalizeFacebookUrl(cadet.facebook);
  const facebookBlock = facebookUrl
    ? `<div class="facebook-block">${qrMarkup(facebookUrl, 'facebook-qr')}<strong>SCAN TO OPEN FACEBOOK PROFILE</strong><span>${escapeHtml(facebookUrl)}</span></div>`
    : '<div class="facebook-block facebook-missing">Facebook profile not provided</div>';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ROTC ID - ${studentId}</title>
<style>
  @font-face {
    font-family: 'ADSSU Stencil';
    src: url('${idStencilFontUrl}') format('truetype');
    font-style: normal;
    font-weight: 400;
  }
  @page { size: 61.8mm 120.1mm; margin: 0; }
  * { box-sizing: border-box; }
  html, body { width: 61.8mm; margin: 0; padding: 0; color: #17251c; background: #fff; font-family: Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .card-page { position: relative; width: 61.8mm; height: 120.1mm; overflow: hidden; padding: 3mm; background: #fff; border: 0.8mm solid #b18a3c; page-break-after: always; break-after: page; }
  .card-page:last-child { page-break-after: auto; break-after: auto; }
  .front { display: grid; grid-template-rows: 10.5mm 44mm 1fr 29mm 4mm; gap: 1mm; justify-items: center; align-items: center; }
  .front-head { display: flex; width: 100%; min-width: 0; align-items: center; justify-content: center; gap: 2mm; padding: 1mm; color: #fff; background: #203d2b; text-align: left; }
  .front-head img { width: 8mm; height: 8mm; flex: 0 0 8mm; object-fit: contain; }
  .front-head-copy { min-width: 0; }
  .front-head strong { display: block; font-family: 'ADSSU Stencil', Georgia, serif; font-size: 7.4pt; line-height: 1.15; letter-spacing: .2px; }
  .front-head span { display: block; margin-top: .8mm; color: #e6d6a9; font-size: 5.8pt; font-weight: 700; letter-spacing: .25px; }
  .photo-frame { width: 44mm; height: 44mm; overflow: hidden; border: .7mm solid #d5c18f; background: #edf0e9; }
  .photo-frame img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .identity { width: 100%; min-width: 0; min-height: 18mm; align-self: center; text-align: center; overflow-wrap: anywhere; }
  .identity .identity-label { display: block; color: #667266; font-size: 5.3pt; font-weight: 800; letter-spacing: .55px; }
  .identity .name { margin-top: .5mm; font-family: 'ADSSU Stencil', Georgia, serif; font-size: 9.2pt; line-height: 1.15; letter-spacing: .15px; font-weight: 400; text-transform: uppercase; overflow-wrap: anywhere; }
  .identity .student-id { margin-top: 1mm; color: #314d37; font-family: 'ADSSU Stencil', Georgia, serif; font-size: 7.8pt; font-weight: 400; letter-spacing: .45px; overflow-wrap: anywhere; }
  .identity .course { margin-top: .7mm; color: #586659; font-size: 6.8pt; }
  .qr-wrap { width: 25mm; height: 29mm; padding: .6mm; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .5mm; justify-self: center; align-self: center; background: #fff; border: .4mm solid #d8ded6; }
  .qr-wrap svg { display: block; width: 20mm; height: 20mm; flex: 0 0 20mm; }
  .qr-label { max-width: 100%; color: #314d37; font-size: 4.1pt; line-height: 1.05; font-weight: 700; text-align: center; overflow-wrap: anywhere; }
  .front-foot { color: #59665a; font-family: 'ADSSU Stencil', Georgia, serif; font-size: 6pt; font-weight: 400; letter-spacing: .4px; text-align: center; }
  .back { padding: 4mm 3.2mm; display: flex; flex-direction: column; }
  .back-head { display: flex; min-height: 18mm; align-items: center; gap: 3mm; border-bottom: .5mm solid #b18a3c; padding-bottom: 2mm; }
  .back-head img { width: 14mm; height: 14mm; object-fit: contain; }
  .back-head strong { display: block; color: #203d2b; font-family: 'ADSSU Stencil', Georgia, serif; font-size: 9.5pt; line-height: 1.2; font-weight: 400; }
  .back-head span { display: block; margin-top: 1mm; color: #667266; font-size: 7pt; }
  .lost-title { margin: 3mm 0 2mm; padding: 2.2mm 1.5mm; color: #fff; background: #203d2b; font-family: 'ADSSU Stencil', Georgia, serif; font-size: 8pt; font-weight: 400; letter-spacing: .5px; text-align: center; }
  .lost-note { margin: 0 0 2.4mm; color: #667266; font-size: 6.5pt; line-height: 1.3; }
  .details { display: grid; gap: 2mm; }
  .detail-row { min-width: 0; min-height: 11mm; padding: 1.5mm 2mm; border: .35mm solid #cbd3ca; background: #fbfcfa; overflow-wrap: anywhere; }
  .detail-row span { display: block; color: #607061; font-size: 6.2pt; font-weight: 800; text-transform: uppercase; letter-spacing: .3px; }
  .detail-row strong { display: block; min-width: 0; margin-top: 1mm; color: #17251c; font-size: 7pt; line-height: 1.25; font-weight: 650; overflow-wrap: anywhere; word-break: normal; }
  .address-row { min-height: 16mm; }
  .facebook-block { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1mm; min-height: 26mm; padding: 1.2mm; border: .35mm solid #cbd3ca; background: #fbfcfa; text-align: center; }
  .facebook-qr { display: block; width: 17mm; height: 17mm; background: #fff; }
  .facebook-block strong { color: #314d37; font-size: 5.7pt; }
  .facebook-block span { max-width: 100%; color: #53645a; font-size: 5.2pt; overflow-wrap: anywhere; word-break: normal; }
  .facebook-missing { color: #667266; font-size: 6pt; }
  .back-foot { margin-top: auto; padding-top: 2mm; color: #788277; border-top: .3mm solid #dce1d8; font-size: 5.7pt; text-align: center; }
  @media screen { body { margin: 12px auto; } .card-page { margin: 0 auto 12px; box-shadow: 0 2px 12px #0002; } }
</style></head>
<body>
  <section class="card-page front">
    <header class="front-head">${logoTag}<div class="front-head-copy"><strong>ROTC CADET ID</strong><span>AGUSAN DEL SUR STATE UNIVERSITY</span></div></header>
    <div class="photo-frame">${photoTag}</div>
    <div class="identity"><span class="identity-label">CADET NAME</span><div class="name">${escapeHtml(fullName)}</div><span class="identity-label">STUDENT ID · ${studentId}</span><div class="course">${escapeHtml(cadet.course || '')} · Year ${escapeHtml(cadet.year_level || '')}</div></div>
    <div class="qr-wrap">${qrMarkup(cadet.qr_code)}<span class="qr-label">${escapeHtml(qrLabel)}</span></div>
    <div class="front-foot">ADSSU ROTC UNIT · OFFICIAL CADET ID</div>
  </section>
  <section class="card-page back">
    <header class="back-head">${logoTag}<div><strong>ADSSU ROTC</strong><span>MAIN · AGUSAN DEL SUR STATE UNIVERSITY</span></div></header>
    <div class="lost-title">IN CASE ID IS LOST</div>
    <p class="lost-note">Please contact the cadet using the information below.</p>
    <div class="details">${contactRows}</div>
    ${facebookBlock}
    <div class="back-foot">This card is for ROTC identification and attendance purposes.</div>
  </section>
  <script>window.addEventListener('load', function () { Promise.resolve(document.fonts && document.fonts.ready).catch(function () {}).finally(function () { setTimeout(function () { window.focus(); window.print(); }, 350); }); });</script>
</body></html>`;
}

function QRPreview({ value, label }) {
  if (!value) throw new Error('A current cadet attendance QR token is required. Ask Admin / S1 to issue one.');
  const modules = makeQR(value);
  const quiet = 4;
  const total = modules.length + quiet * 2;
  const path = [];
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) path.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
  }));
  const graphic = <svg role="img" viewBox={`0 0 ${total} ${total}`} aria-label="Cadet attendance QR code" shapeRendering="crispEdges"><rect width={total} height={total} fill="#fff"/><path d={path.join('')} fill="#111"/></svg>;
  return label ? <div className="id-qr-preview-wrap">{graphic}<span className="id-qr-preview-label">{label}</span></div> : graphic;
}

export default function IDCardModal({ cadet, onClose, onCadetUpdated, adminMode = false }) {
  const [currentCadet, setCurrentCadet] = useState(cadet);
  const [photoData, setPhotoData] = useState('');
  const [photoPreview, setPhotoPreview] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [photoMessage, setPhotoMessage] = useState('');
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [qrLoading, setQrLoading] = useState(!cadet.qr_code);
  const [qrError, setQrError] = useState('');
  const [actionDialog, setActionDialog] = useState(null);
  const [savedPhotoState, setSavedPhotoState] = useState(cadet.photo_path ? 'checking' : 'missing');
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const { photoUrl: savedPhotoUrl, logoUrl } = getUrls(currentCadet);
  const photoUrl = photoPreview || savedPhotoUrl;
  const fullName = `${currentCadet.first_name || ''} ${currentCadet.last_name || ''}`.trim();
  const canPrint = Boolean(currentCadet.photo_path) && savedPhotoState === 'ready';

  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusableSelector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const focusableItems = () => Array.from(dialog?.querySelectorAll(focusableSelector) || []).filter((element) => element.getClientRects().length > 0);
    dialog?.querySelector('.icon-close-button')?.focus();

    function handleDialogKeys(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusableItems();
      if (!items.length) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (!dialog?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleDialogKeys);
    return () => {
      document.removeEventListener('keydown', handleDialogKeys);
      document.body.style.overflow = previousOverflow;
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  async function loadPermanentQrCode() {
    setQrLoading(true);
    setQrError('');
    try {
      const endpoint = adminMode
        ? `cadets.php?action=qr&id=${encodeURIComponent(currentCadet.cadet_id)}`
        : 'my-qr.php';
      const result = await api(endpoint);
      if (!result?.qr_code) throw new Error('The server did not return this cadet’s permanent QR code.');
      const updatedCadet = { ...currentCadet, qr_code: result.qr_code };
      setCurrentCadet(updatedCadet);
      onCadetUpdated?.(updatedCadet);
    } catch (error) {
      setQrError(error.message || 'Could not load the permanent QR code.');
    } finally {
      setQrLoading(false);
    }
  }

  useEffect(() => {
    if (currentCadet.qr_code) {
      setQrLoading(false);
      return;
    }
    loadPermanentQrCode();
    // A new modal is mounted for each cadet. Load the same permanent QR when it is not already in memory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cadet.cadet_id, adminMode]);

  useEffect(() => {
    let active = true;
    if (!currentCadet.photo_path) {
      setSavedPhotoState('missing');
      return () => { active = false; };
    }
    setSavedPhotoState('checking');
    const { photoUrl: existingPhotoUrl } = getUrls(currentCadet);
    confirmPhotoLoads(existingPhotoUrl)
      .then(() => { if (active) setSavedPhotoState('ready'); })
      .catch(() => {
        if (active) {
          setSavedPhotoState('missing');
          setPhotoError('The saved photo record exists, but its image file cannot be opened. Please upload and save your photo again.');
        }
      });
    return () => { active = false; };
  }, [currentCadet.photo_path]);

  async function choosePhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setPhotoError('');
    setPhotoMessage('');
    try {
      const croppedPhoto = await photoFileToDataUrl(file);
      setPhotoData(croppedPhoto);
      setPhotoPreview(croppedPhoto);
      setPhotoMessage('Photo cropped to a square. Select “Save ID photo” to keep it on your account.');
    } catch (error) {
      setPhotoError(error.message || 'Could not prepare that photo. Please choose another image.');
    } finally {
      event.target.value = '';
    }
  }

  async function savePhoto() {
    if (!photoData || savingPhoto) return;
    setSavingPhoto(true);
    setPhotoError('');
    setPhotoMessage('');
    let photoSavedOnServer = false;
    try {
      // The API verifies the new file and commits its relative path before returning.
      const uploadResult = await api('photo.php', 'POST', { photo_data: photoData, cadet_id: currentCadet.cadet_id });
      const updatedCadet = uploadResult?.cadet;
      if (!uploadResult?.file_verified || !updatedCadet?.photo_path) {
        throw new Error(uploadResult?.message || 'The server could not verify the saved ID photo. Please try again.');
      }
      photoSavedOnServer = true;
      const mergedCadet = { ...currentCadet, ...updatedCadet, qr_code: currentCadet.qr_code };
      setCurrentCadet(mergedCadet);
      setPhotoData('');
      setPhotoPreview('');
      onCadetUpdated?.(mergedCadet);

      const { photoUrl: savedUrl } = getUrls(mergedCadet);
      await confirmPhotoLoads(savedUrl);
      setSavedPhotoState('ready');
      setPhotoMessage('Your ID photo has been saved, opened, and verified. Printing is now available.');
    } catch (error) {
      setPhotoError(photoSavedOnServer
        ? `The server saved the photo, but the app could not display it: ${error.message}`
        : (error.message || 'Could not save your ID photo. Please try again.'));
      setSavedPhotoState(photoSavedOnServer ? 'error' : (currentCadet.photo_path ? 'ready' : 'missing'));
    } finally {
      setSavingPhoto(false);
    }
  }

  async function handlePhotoRestored(result) {
    const mergedCadet = { ...currentCadet, ...(result?.cadet || {}), qr_code: currentCadet.qr_code };
    setCurrentCadet(mergedCadet);
    setPhotoData('');
    setPhotoPreview('');
    setPhotoError('');
    setSavedPhotoState('checking');
    onCadetUpdated?.(mergedCadet);
    try {
      const { photoUrl: restoredUrl } = getUrls(mergedCadet);
      await confirmPhotoLoads(restoredUrl);
      setSavedPhotoState('ready');
      setPhotoMessage('The selected saved photo is restored and verified.');
    } catch (error) {
      setSavedPhotoState('error');
      setPhotoError('The photo was restored on the server, but the app could not display it: ' + (error.message || 'Please reload the ID card.'));
    }
  }

  function printCard() {
    if (!currentCadet.qr_code) { setActionDialog({ type: 'info', title: 'Permanent QR code is not ready', message: 'The permanent QR code is still loading. Please try again in a moment.' }); return; }
    if (!canPrint || photoData || savingPhoto) {
      setActionDialog({ type: 'info', title: 'ID photo needs verification', message: 'Save and verify your ID photo before printing.' });
      return;
    }
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setActionDialog({ type: 'info', title: 'Print window blocked', message: 'Allow pop-ups for this site to print or save the ID card as a PDF.' });
      return;
    }
    printWindow.document.open();
    printWindow.document.write(makePrintDocument(currentCadet));
    printWindow.document.close();
  }

  async function downloadWordCard() {
    if (!currentCadet.qr_code) { setActionDialog({ type: 'info', title: 'Permanent QR code is not ready', message: 'The permanent QR code is still loading. Please try again in a moment.' }); return; }
    if (!canPrint || photoData || savingPhoto) {
      setActionDialog({ type: 'info', title: 'ID photo needs verification', message: 'Save and verify your ID photo before exporting the Word ID card.' });
      return;
    }
    try {
      const { photoUrl: finalPhotoUrl, logoUrl: finalLogoUrl } = getUrls(currentCadet);
      const [photoDataUri, logoDataUri, attendanceQrData, facebookQrData, stencilFontData] = await Promise.all([
        imageUrlToDataUri(finalPhotoUrl),
        imageUrlToDataUri(finalLogoUrl),
        svgToPngDataUri(qrMarkup(currentCadet.qr_code)),
        normalizeFacebookUrl(currentCadet.facebook) ? svgToPngDataUri(qrMarkup(normalizeFacebookUrl(currentCadet.facebook))) : Promise.resolve(''),
        imageUrlToDataUri(idStencilFontUrl),
      ]);
      const facebookUrl = normalizeFacebookUrl(currentCadet.facebook);
      const safeId = String(currentCadet.student_id || 'CADET').replace(/[^A-Za-z0-9_-]+/g, '_');
      const fullNameText = escapeHtml(`${currentCadet.first_name || ''} ${currentCadet.last_name || ''}`.trim());
      const cell = (content, style = '') => `<td style="${style}">${content}</td>`;
      const style = `
        @font-face { font-family:'ADSSU Stencil'; src:url('${stencilFontData}') format('truetype'); font-style:normal; font-weight:400; }
        @page Section1 { size:6.18cm 12.01cm; margin:0cm; }
        div.Section1 { page:Section1; }
        body { margin:0; padding:0; font-family:Arial,Helvetica,sans-serif; color:#17251c; }
        .card { width:6.18cm; height:12.01cm; border:0.8mm solid #b18a3c; border-collapse:collapse; table-layout:fixed; mso-table-lspace:0pt; mso-table-rspace:0pt; }
        .card td { padding:1.1mm 2mm; text-align:center; vertical-align:middle; }
        .green { background:#203d2b; color:#fff; font-weight:bold; }
        .gold { color:#e6d6a9; font-size:7pt; }
        .photo { width:4.4cm; height:4.4cm; object-fit:cover; border:0.7mm solid #d5c18f; }
        .seal { width:1.4cm; height:1.4cm; object-fit:contain; }
        .name { font-family:'ADSSU Stencil',Georgia,serif; font-weight:400; font-size:11pt; text-transform:uppercase; }
        .student { font-family:'ADSSU Stencil',Georgia,serif; color:#314d37; font-weight:400; font-size:9pt; }
        .id-label { display:block; color:#667266; font-size:6pt; font-weight:bold; letter-spacing:.4pt; }
        .front-seal { width:.72cm; height:.72cm; object-fit:contain; vertical-align:middle; margin-right:1.5mm; }
        .small { font-size:7pt; color:#586659; }
        .attendance-qr { width:2.1cm; height:2.1cm; }
        .qr-caption { display:block; color:#314d37; font-size:4.2pt; line-height:1.1; font-weight:bold; }
        .info { text-align:left!important; border:0.3mm solid #cbd3ca; background:#fbfcfa; font-size:7pt; padding:1.5mm 2mm!important; word-wrap:break-word; overflow-wrap:anywhere; white-space:normal; }
        .facebook-qr { width:1.8cm; height:1.8cm; }
        .scan { font-size:6pt; font-weight:bold; color:#314d37; }
        .url { font-size:5pt; color:#53645a; }
        .footer { font-size:6pt; color:#667266; }
      `;
      const front = `<div class="Section1"><table class="card"><tr>${cell(`<img class="front-seal" src="${logoDataUri}" alt=""><strong>ROTC CADET ID</strong><br><span class="gold">AGUSAN DEL SUR STATE UNIVERSITY</span>`,'height:10mm;background:#203d2b;color:#fff;font-size:8pt;')}</tr><tr>${cell(`<img class="photo" src="${photoDataUri}" alt="Cadet photo">`,'height:47mm;')}</tr><tr>${cell(`<span class="id-label">CADET NAME</span><div class="name">${fullNameText}</div><span class="id-label">STUDENT ID · ${escapeHtml(currentCadet.student_id || '')}</span><div class="small">${escapeHtml(currentCadet.course || '')} · Year ${escapeHtml(currentCadet.year_level || '')}</div>`,'height:18mm;')}</tr><tr>${cell(`<img class="attendance-qr" src="${attendanceQrData}" alt="Attendance QR code"><br><span class="qr-caption">${escapeHtml(qrLabel)}</span>`,'height:29mm;')}</tr><tr>${cell('<span class="footer">ADSSU ROTC UNIT · OFFICIAL CADET ID</span>','height:6mm;')}</tr></table></div>`;
      const facebookBlock = facebookUrl
        ? `<img class="facebook-qr" src="${facebookQrData}" alt="Facebook profile QR"><br><span class="scan">SCAN TO OPEN MY FACEBOOK PROFILE</span><br><span class="url">${escapeHtml(facebookUrl)}</span>`
        : '<span class="small">Facebook profile not provided</span>';
      const back = `<div class="Section1"><table class="card"><tr>${cell(`<img class="seal" src="${logoDataUri}" alt="ADSSU ROTC seal"><br><strong>ADSSU ROTC</strong><br><span class="small">AGUSAN DEL SUR STATE UNIVERSITY</span>`,'height:16mm;')}</tr><tr>${cell('IN CASE ID IS LOST','height:7mm;background:#203d2b;color:#fff;font-weight:bold;font-size:9pt;')}</tr><tr>${cell('Please contact the cadet using the information below.','height:6mm;font-size:7pt;color:#667266;')}</tr><tr>${cell(`<strong class="small">CONTACT NUMBER</strong><br>${escapeHtml(currentCadet.contact_no || 'Not provided')}`,'height:10mm;text-align:left;')}</tr><tr>${cell(`<strong class="small">ADDRESS</strong><br>${escapeHtml(currentCadet.address || 'Not provided')}`,'height:16mm;text-align:left;')}</tr><tr>${cell(`<strong class="small">EMAIL</strong><br>${escapeHtml(currentCadet.email || 'Not provided')}`,'height:12mm;text-align:left;')}</tr><tr>${cell(facebookBlock,'height:28mm;')}</tr><tr>${cell('<span class="footer">This card is for ROTC identification and attendance purposes.</span>','height:4mm;')}</tr></table></div>`;
      const wordHtml = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><meta name="ProgId" content="Word.Document"><title>ROTC ID - ${escapeHtml(currentCadet.student_id || '')}</title><style>${style}</style></head><body>${front}${back}</body></html>`;
      const blob = new Blob(['\ufeff', wordHtml], { type: 'application/msword;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `ADSSU-ROTC-ID-${safeId}.doc`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (error) {
      setActionDialog({ type: 'info', title: 'Word export could not be completed', message: error.message || 'Could not export the editable Word ID card.' });
    }
  }

  return (
    <>
    <div className="modal-backdrop id-card-modal-backdrop" onClick={onClose}>
      <div ref={dialogRef} tabIndex={-1} className="panel modal id-card-modal tac-panel tac-corners" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="id-card-modal-title" aria-describedby="id-card-modal-description">
        <div className="id-card-modal-heading">
          <div><h2 className="title-2" id="id-card-modal-title">{adminMode ? `ID card for ${fullName}` : 'My ROTC ID card'}</h2><p className="muted" id="id-card-modal-description">{adminMode ? 'Upload this cadet’s photo here, then save and print the ID card.' : 'Review the front and back, save your photo, then print or export your ID card.'}</p></div>
          <button type="button" className="btn btn-quiet icon-btn icon-close-button" onClick={onClose} aria-label="Close ID card"><Icon name="close" size={19} /></button>
        </div>
        <p className="id-card-size-note"><Icon name="ruler" size={16} />Finished size per side: <strong>6.18 cm × 12.01 cm</strong> (2.43 in × 4.73 in)</p>
        <section className="id-card-photo-upload" aria-label="Upload your ID photo">
          <div className="id-card-photo-upload-copy">
            <div>
              <strong className="upload-section-title"><Icon name="camera" size={17} />{canPrint ? 'Replace your ID photo' : 'Add your ID photo'}</strong>
              <p>Choose any JPG, PNG, or WEBP photo. You do not need a 2×2 image, it is cropped to a square around its center.</p>
            </div>
            <label className="id-photo-choose-button">
              <Icon name="upload" size={15} />Choose photo
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} />
            </label>
          </div>
          {photoPreview && <div className="id-card-photo-selected"><img src={photoPreview} alt="Square crop preview of your ID photo" /><span>Square photo preview, not saved yet</span></div>}
          {photoError && <p className="id-photo-feedback is-error" role="alert">{photoError}</p>}
          {photoMessage && photoData && <p className="id-photo-feedback is-success" role="status">{photoMessage}</p>}
          {photoData && <button type="button" className="btn btn-primary" onClick={savePhoto} disabled={savingPhoto}>{savingPhoto ? 'Saving and verifying' : 'Save ID photo'}</button>}
          {savedPhotoState === 'checking' && !photoData && <p className="id-photo-feedback" role="status">Checking your saved ID photo</p>}
          {savedPhotoState === 'missing' && !photoData && <p className="id-card-warning">No verified ID photo is saved yet. Choose a photo above, then select Save ID photo. Printing stays disabled until the server confirms the photo.</p>}
          {canPrint && !photoData && <p className="id-photo-saved-note" role="status"><Icon name="checkCircle" size={16} />{photoMessage || 'Your ID photo is saved and ready. You can replace it anytime with Choose photo.'}</p>}
        </section>
        {adminMode && <CadetPhotoHistory cadet={currentCadet} onRestored={handlePhotoRestored} />}
        <div className="id-card-qr-status" role="status">
          {qrLoading ? <span>Loading permanent QR code…</span> : qrError ? <span className="text-danger">{qrError} Close and reopen this ID card to retry loading the existing permanent code.</span> : <span><Icon name="checkCircle" size={15} /> Permanent QR code ready. It will remain the same on future ID card reprints.</span>}
        </div>
        <div className="id-card-preview-grid">
          <div className="id-card-preview-side">
            <div className="id-preview-card id-preview-front">
              <div className="id-preview-head"><img src={logoUrl} alt="" /><div><strong>ROTC CADET ID</strong><span>AGUSAN DEL SUR STATE UNIVERSITY</span></div></div>
              <div className="id-preview-photo">{photoUrl ? <img src={photoUrl} alt={`${fullName} square-cropped ID photo`} /> : <span><Icon name="camera" size={20} />PHOTO NOT SAVED</span>}</div>
              <div className="id-preview-name"><small className="id-preview-overline">CADET NAME</small><strong>{fullName}</strong><span>STUDENT ID · {currentCadet.student_id}</span><small>{currentCadet.course} · Year {currentCadet.year_level}</small></div>
              <div className="id-preview-qr">{currentCadet.qr_code ? <QRPreview value={currentCadet.qr_code} label={`ADSSU-ROTC- ${fullName}`} /> : <span className="id-preview-qr-pending">Loading permanent QR…</span>}</div>
              <small className="id-preview-footer">ADSSU ROTC UNIT</small>
            </div>
            <span className="id-preview-label">FRONT</span>
          </div>
          <div className="id-card-preview-side">
            <div className="id-preview-card id-preview-back">
              <div className="id-preview-back-head"><img src={logoUrl} alt="ADSSU ROTC logo"/><strong>ADSSU ROTC<small>MAIN</small></strong></div>
              <div className="id-preview-lost-title">IN CASE ID IS LOST</div>
              {[
                ['Contact Number', currentCadet.contact_no, 'phone'],
                ['Address', currentCadet.address, 'mapPin'],
                ['Email', currentCadet.email, 'mail'],
              ].map(([label, value, icon]) => <div className="id-preview-detail" key={label}><span><Icon name={icon} size={11} />{label}</span><strong>{value || 'Not provided'}</strong></div>)}
              <div className="id-preview-facebook">{normalizeFacebookUrl(currentCadet.facebook) ? <><QRPreview value={normalizeFacebookUrl(currentCadet.facebook)} /><strong>SCAN TO OPEN FACEBOOK PROFILE</strong><span>{normalizeFacebookUrl(currentCadet.facebook)}</span></> : <small>Facebook profile not provided</small>}</div>
              <small className="id-preview-footer">ROTC IDENTIFICATION CARD</small>
            </div>
            <span className="id-preview-label">BACK</span>
          </div>
        </div>
        <div className="id-card-export-actions">
          <button type="button" className="btn btn-primary" onClick={printCard} disabled={!canPrint || Boolean(photoData) || savingPhoto || qrLoading || !currentCadet.qr_code}><Icon name="printer" size={17} />{photoData ? 'Save photo before printing' : 'Print or save as PDF'}</button>
          <button type="button" className="btn btn-secondary" onClick={downloadWordCard} disabled={!canPrint || Boolean(photoData) || savingPhoto || qrLoading || !currentCadet.qr_code}><Icon name="fileWord" size={17} />Export editable Word file</button>
        </div>
        <p className="id-card-print-help">The PDF and the Word file both use 6.18 cm × 12.01 cm per side. In Word, open Layout, then Size, then More Paper Sizes to adjust the size before printing.</p>
      </div>
    </div>
    <ActionDialog dialog={actionDialog} onClose={() => setActionDialog(null)} />
    </>
  );
}

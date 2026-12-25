import { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserQRCodeReader } from '@zxing/browser';
import { api, formatDate, formatTime, formatDateTime, todayISO } from '../api.js';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Status from './Status.jsx';
import Empty from './Empty.jsx';
import Notice from './Notice.jsx';
import ActionDialog from './ActionDialog.jsx';
import { OFFLINE_PHOTO_CACHE, cacheOfflineRoster, cacheOfflineSessions, countOfflineRoster, enqueueOfflineScan, findOfflineCadet, listOfflineQueue, readOfflineRoster, readOfflineSessions, updateOfflineQueueItem } from '../offlineAttendance.js';

function resolveCadetPhotoUrl(photoPath, cadetId) {
  if (!photoPath || !Number.isInteger(Number(cadetId)) || Number(cadetId) <= 0) return '';
  const path = import.meta.env.DEV || import.meta.env.VITE_ROTC_MEDIA_PROXY === 'true'
    ? new URL('/api/cadet-photo.php', window.location.origin)
    : new URL('api/cadet-photo.php', new URL(import.meta.env.BASE_URL, window.location.href));
  path.searchParams.set('id', String(Number(cadetId)));
  return path.href;
}

function getAttendanceWindow(session) {
  if (!session?.training_date || !session?.attendance_open_time || !session?.attendance_close_time) {
    return { state: 'unknown', label: 'Attendance window not available' };
  }
  const date = String(session.training_date).slice(0, 10);
  const openTime = String(session.attendance_open_time).slice(0, 8);
  const closeTime = String(session.attendance_close_time).slice(0, 8);
  const opensAt = new Date(`${date}T${openTime}+08:00`);
  const closesAt = new Date(`${date}T${closeTime}+08:00`);
  if (Number.isNaN(opensAt.getTime()) || Number.isNaN(closesAt.getTime())) {
    return { state: 'unknown', label: 'Attendance window not available' };
  }
  const now = Date.now();
  const range = `${formatTime(session.attendance_open_time)}–${formatTime(session.attendance_close_time)} Philippine Time`;
  if (now < opensAt.getTime()) return { state: 'upcoming', label: `Opens at ${formatTime(session.attendance_open_time)}`, range };
  if (now > closesAt.getTime()) return { state: 'closed', label: 'Attendance window is closed', range };
  return { state: 'open', label: `Open now · closes at ${formatTime(session.attendance_close_time)}`, range };
}

function chooseDefaultOpenSession(sessions) {
  const open = (sessions || []).filter((session) => session.session_status === 'Open');
  if (!open.length) return null;
  const active = open.find((session) => getAttendanceWindow(session).state === 'open');
  if (active) return active;
  const upcoming = open.filter((session) => getAttendanceWindow(session).state === 'upcoming')
    .sort((a, b) => {
      const aAt = new Date(`${String(a.training_date).slice(0, 10)}T${String(a.attendance_open_time).slice(0, 8)}+08:00`).getTime();
      const bAt = new Date(`${String(b.training_date).slice(0, 10)}T${String(b.attendance_open_time).slice(0, 8)}+08:00`).getTime();
      return aAt - bAt;
    });
  if (upcoming.length) return upcoming[0];
  const today = open.find((session) => String(session.training_date).slice(0, 10) === todayISO());
  return today || open[0];
}

export default function Scanner({ notify, handleError, goto, canManageCadets = false, attendanceOfficer = false, platoonName = '', offlineOfficerId = null }) {
  const [schedules, setSchedules] = useState([]);
  const [scheduleId, setScheduleId] = useState('');
  const [mode, setMode] = useState('IN');
  const [roster, setRoster] = useState([]);
  const [code, setCode] = useState('');
  const [result, setResult] = useState(null);
  const [panelMinimized,setPanelMinimized] = useState(false);
  const [panelPosition,setPanelPosition] = useState(null);
  useEffect(()=>{const clampPanel=()=>{const node=resultRef.current;if(!node||!panelPosition)return;const width=node.offsetWidth,height=node.offsetHeight;setPanelPosition(current=>current?{left:Math.max(8,Math.min(current.left,window.innerWidth-width-8)),top:Math.max(8,Math.min(current.top,window.innerHeight-height-8))}:current);};const frame=requestAnimationFrame(clampPanel);window.addEventListener('resize',clampPanel);return()=>{cancelAnimationFrame(frame);window.removeEventListener('resize',clampPanel);};},[panelPosition,panelMinimized,result]);
  const [cameraFacing,setCameraFacing] = useState('environment');
  const [manualKeyboard,setManualKeyboard] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [photoLoadFailed, setPhotoLoadFailed] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [offlineReady, setOfflineReady] = useState(false);
  const [offlineCadetCount, setOfflineCadetCount] = useState(0);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [failedSyncCount, setFailedSyncCount] = useState(0);
  const [failedQueue, setFailedQueue] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [actionDialog, setActionDialog] = useState(null);

  const videoRef = useRef(null);
  const codeInputRef = useRef(null);
  const resultRef = useRef(null);
  const panelDragRef = useRef(null);
  const lastSubmitRef = useRef({code:'',at:0});
  const readerRef = useRef(null);
  const controlsRef = useRef(null);
  const cameraSessionRef = useRef(0);
  const scanInFlightRef = useRef(false);
  const syncingRef = useRef(false);
  const lastScan = useRef({ code: '', lastSeen: 0 });
  const live = useRef({ scheduleId: '', mode: 'IN' });
  live.current = { scheduleId, mode };

  useEffect(()=>{
    if(!attendanceOfficer||manualKeyboard)return;
    const frame=requestAnimationFrame(()=>codeInputRef.current?.focus?.({preventScroll:true}));
    return ()=>cancelAnimationFrame(frame);
  },[attendanceOfficer,manualKeyboard]);

  useEffect(() => {
    api('schedules.php').then(async (r) => {
      setSchedules(r.data);
      if (attendanceOfficer && offlineOfficerId) await cacheOfflineSessions(r.data,offlineOfficerId).catch(() => {});
      const pick = chooseDefaultOpenSession(r.data);
      if (pick) setScheduleId(String(pick.schedule_id));
    }).catch(async (error) => {
      if (!navigator.onLine || !error.status) {
        setOnline(false);
        const cached = attendanceOfficer && offlineOfficerId ? await readOfflineSessions(offlineOfficerId).catch(() => []) : [];
        setSchedules(cached);
        const pick = chooseDefaultOpenSession(cached);
        if (pick) setScheduleId(String(pick.schedule_id));
      } else handleError(error);
    });
  }, [handleError,attendanceOfficer,offlineOfficerId]);

  const loadRoster = useCallback(() => {
    if (!scheduleId) { setRoster([]); return Promise.resolve(); }
    return api(`attendance.php?action=roster&schedule_id=${encodeURIComponent(scheduleId)}`)
      .then((r) => setRoster(r.data))
      .catch(async (error) => {
        if (!navigator.onLine || !error.status) {
          setOnline(false);
          const cached = attendanceOfficer && offlineOfficerId ? await readOfflineRoster(scheduleId,offlineOfficerId).catch(() => []) : [];
          setRoster(cached);
          return;
        }
        handleError(error);
      });
  }, [scheduleId,handleError,attendanceOfficer,offlineOfficerId]);

  const refreshOfflineReadiness = useCallback(async () => {
    if (!scheduleId || !navigator.onLine) return;
    try {
      const response = await api(`attendance.php?action=offline_roster&schedule_id=${encodeURIComponent(scheduleId)}`);
      const count = await cacheOfflineRoster(scheduleId,response.data,offlineOfficerId);
      setOfflineCadetCount(count);
      setOfflineReady(count > 0);
      const photos = response.data.filter((row) => row.photo_path && row.cadet_id);
      if ('caches' in window) {
        const cache = await caches.open(OFFLINE_PHOTO_CACHE);
        for (const cadet of photos) {
          try {
            const url = resolveCadetPhotoUrl(cadet.photo_path, cadet.cadet_id);
            const image = await fetch(url, { credentials: 'same-origin' });
            if (image.ok) await cache.put(url, image.clone());
          } catch { /* A missing photo does not block offline attendance. */ }
        }
      }
      return count;
    } catch (error) {
      if (error.status === 401) handleError(error);
      else if (!error.status) {
        setOnline(false);
        const cachedCount = await countOfflineRoster(scheduleId,offlineOfficerId).catch(() => 0);
        setOfflineCadetCount(cachedCount);
        setOfflineReady(cachedCount > 0);
        return cachedCount;
      }
      return 0;
    }
  }, [scheduleId,handleError,offlineOfficerId]);

  const refreshPendingCount = useCallback(async () => {
    if (!attendanceOfficer || !offlineOfficerId) { setPendingSyncCount(0);setFailedSyncCount(0);setFailedQueue([]);return []; }
    const items = await listOfflineQueue(offlineOfficerId).catch(() => []);
    setPendingSyncCount(items.filter((item) => item.status === 'pending' || item.status === 'syncing').length);
    const failed = items.filter((item) => item.status === 'failed');
    setFailedSyncCount(failed.length);
    setFailedQueue(failed);
    return items;
  }, [attendanceOfficer,offlineOfficerId]);

  const syncPendingAttendance = useCallback(async () => {
    if (!navigator.onLine || syncingRef.current) return;
    const items = await refreshPendingCount();
    const pending = items.filter((item) => item.status === 'pending' || item.status === 'syncing');
    if (!pending.length) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      for (const item of pending) {
        await updateOfflineQueueItem(item.request_id,offlineOfficerId,{status:'syncing',error:null});
        try {
          await api('attendance.php?action=offline_sync', 'POST', { event: item });
          await updateOfflineQueueItem(item.request_id,offlineOfficerId,{status:'synced',error:null,synced_at:new Date().toISOString()});
        } catch (error) {
          const sessionExpired = error.status === 401;
          const wrongOfficer = error.status === 403;
          const retryable = sessionExpired || (!error.status || Number(error.status) >= 500 || error.status === 429);
          await updateOfflineQueueItem(item.request_id,offlineOfficerId,{
            status: retryable ? 'pending' : 'failed',
            error: sessionExpired || wrongOfficer
              ? 'This scan belongs to the original Attendance Officer account. Sign in using that same account before synchronizing.'
              : error.message,
          });
          if(error.status===403||error.status===409)setResult({type:'error',code:'offline_sync_conflict',message:'Offline Sync Conflict. The server rejected this queued scan or the current account is not authorized. It remains in its original account queue for review.'});
          else if(sessionExpired)setResult({type:'error',code:'auth_error',message:'Server/Auth Error. Your sign-in token expired before synchronization. Sign in using the original officer account; the queue was retained.'});
          else if(retryable)setResult({type:'error',code:'server_error',message:'Server/Auth Error. The server did not confirm this queued scan. It remains pending in the original officer account.'});
          if (sessionExpired) { handleError(error); break; }
          if (retryable || wrongOfficer) break;
        }
      }
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      await refreshPendingCount();
      if (navigator.onLine) loadRoster();
    }
  }, [attendanceOfficer,offlineOfficerId,handleError, loadRoster, refreshPendingCount]);

  const retryFailedAttendance = useCallback(async () => {
    const failed = (await listOfflineQueue(offlineOfficerId).catch(() => [])).filter((item) => item.status === 'failed');
    for (const item of failed) await updateOfflineQueueItem(item.request_id,offlineOfficerId,{status:'pending',error:null});
    await refreshPendingCount();
    await syncPendingAttendance();
  }, [offlineOfficerId,refreshPendingCount, syncPendingAttendance]);

  useEffect(() => {
    const onOnline = () => { setOnline(true); refreshOfflineReadiness(); syncPendingAttendance(); };
    const onOffline = () => setOnline(false);
    const onFocus = () => { if (navigator.onLine) syncPendingAttendance(); };
    const onVisible = () => { if (document.visibilityState === 'visible' && navigator.onLine) syncPendingAttendance(); };
    const onPageShow = () => { if (navigator.onLine) syncPendingAttendance(); };
    const onMessage = (event) => { if (event.data?.type === 'ADSSU_SYNC_PENDING_ATTENDANCE') syncPendingAttendance(); };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    refreshPendingCount();
    if (navigator.onLine) {
      refreshOfflineReadiness();
      syncPendingAttendance();
    }
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, [refreshOfflineReadiness, refreshPendingCount, syncPendingAttendance]);



  const submitCode = useCallback(async (value) => {
    if (scanInFlightRef.current) return;
    const now=Date.now();
    if(lastSubmitRef.current.code===value&&now-lastSubmitRef.current.at<2500){setResult({type:'info',code:'duplicate_cooldown',duplicate:true,message:'Duplicate scan ignored. Wait for the current attendance result before scanning this same QR again.'});return;}
    lastSubmitRef.current={code:value,at:now};
    setPhotoLoadFailed(false);
    scanInFlightRef.current = true;
    const { scheduleId: sid, mode: selectedMode } = live.current;
    if (!sid) {
      setResult({ type: 'error', message: 'Select a training schedule first.' });
      scanInFlightRef.current = false;
      return;
    }

    const recordOffline = async () => {
      if (!attendanceOfficer || !offlineOfficerId) throw new Error('Offline scanning is available only to a signed-in Attendance Officer account.');
      const cadet = await findOfflineCadet(sid,value,offlineOfficerId);
      if (!cadet) {
        setResult({type:'error',code:'wrong_platoon',message:'Wrong Platoon or QR not in this officer’s prepared offline roster. Reconnect to verify the QR; no other cadet identity is shown.'});
        return;
      }
      const recordedAt = new Date().toISOString();
      const queued = await enqueueOfflineScan({sessionId:sid,cadet,direction:selectedMode,recordedAt,officerId:offlineOfficerId,userId:offlineOfficerId});
      setPhotoLoadFailed(false);
      const duplicate = queued.duplicate;
      setResult({
        type: duplicate ? 'info' : 'success',
        qrVerified: true,
        attendanceRecorded: false,
        pendingSync: !duplicate,
        duplicate,
        attemptedDirection: selectedMode,
        message: duplicate ? 'Duplicate offline scan ignored. The earlier scan is still pending synchronization.' : `${cadet.first_name} ${cadet.last_name} was verified and queued as ${selectedMode}. Pending synchronization.`,
        cadet: { ...cadet, name: [cadet.first_name, cadet.middle_name, cadet.last_name].filter(Boolean).join(' ') },
        eventType: selectedMode,
        recordedAt,
        photoPath: cadet.photo_path,
        offline: true,
      });
      await refreshPendingCount();
      try { await navigator.serviceWorker?.ready.then((registration) => registration.sync?.register('adssu-rotc-attendance-sync')); } catch { /* Foreground online/focus sync remains available. */ }
    };

    try {
      if (!navigator.onLine) {
        await recordOffline();
        return;
      }
      try {
        const res = await api('attendance.php?action=scan', 'POST', {
          schedule_id: Number(sid), qr_code: value, direction: selectedMode,
        });
        setPhotoLoadFailed(false);
        setResult({ type: res.duplicate ? 'info' : 'success', qrVerified: true, attendanceRecorded: !res.duplicate,
          duplicate: Boolean(res.duplicate), message: res.message, cadet: res.cadet, status: res.status,
          eventType: res.event_type, attemptedDirection: selectedMode, recordedAt: res.recorded_at, photoPath: res.cadet?.photo_path });
        loadRoster();
      } catch (err) {
        if ((!err.status && /Cannot connect|Failed to fetch|NetworkError/i.test(err.message || '')) || [502, 503, 504].includes(Number(err.status))) {
          setOnline(false);
          await recordOffline();
          return;
        }
        if (err.status === 401) { setResult({type:'error',code:'auth_error',message:'Server/Auth Error. Your sign-in session has expired. Sign in again before scanning.'}); handleError(err); return; }
        if (err.status===403 && /wrong platoon|pending (?:or inactive )?platoon assignment|not authorized for your assigned platoon/i.test(err.message||'')) { setResult({type:'error',code:'wrong_platoon',message:/pending (?:or inactive )?platoon assignment/i.test(err.message||'')?'Pending or inactive platoon assignment. Contact Admin / S1 Personnel.':'Wrong Platoon. This QR is not authorized for your assigned platoon.'}); return; }
        if(err.status===403){setResult({type:'error',code:'auth_error',message:'Server/Auth Error. Your security session may have expired. Refresh the page and sign in again.'});handleError(err);return;}
        let recognizedCadet = null;
        if (err.status>=500) { setResult({type:'error',code:'server_error',message:'Server/Auth Error. The server could not confirm this scan. No attendance success is shown.'}); return; }
        if (!/QR code not recognized|QR token not recognized|old or replaced QR code/i.test(err.message || '')) {
          try {
            const lookup = await api('attendance.php?action=lookup', 'POST', { qr_code: value });
            recognizedCadet = lookup.cadet || null;
          } catch { /* Keep the original attendance error. */ }
        }
        setPhotoLoadFailed(false);
        const windowClosed = /attendance window is closed|attendance is not open for this training session/i.test(err.message || '');
        setResult({ type: 'error', code:undefined, qrVerified: Boolean(recognizedCadet), attendanceRecorded: false,
          windowClosed, attemptedDirection: selectedMode, message: err.message, cadet: recognizedCadet || undefined,
          photoPath: recognizedCadet?.photo_path || null });
      }
    } catch (err) {
      setResult({ type: 'error', message: err.message || 'Offline scan could not be saved on this device.' });
    } finally {
      scanInFlightRef.current = false;
      if(attendanceOfficer) requestAnimationFrame(()=>codeInputRef.current?.focus?.({preventScroll:true}));
    }
  }, [attendanceOfficer, offlineOfficerId, handleError, loadRoster, refreshPendingCount]);

  function onSubmit(event) {
    event.preventDefault();
    const scannedCode = code.trim();
    if (!scannedCode) return;
    submitCode(scannedCode);
    setCode('');
    if(attendanceOfficer)requestAnimationFrame(()=>codeInputRef.current?.focus?.({preventScroll:true}));
  }

  const stopCamera = useCallback(() => {
    // Invalidate a camera startup that may still be awaiting browser permission.
    cameraSessionRef.current += 1;
    scanInFlightRef.current = false;
    lastScan.current = { code: '', lastSeen: 0 };

    try { controlsRef.current?.stop(); } catch { /* camera may already be stopped */ }
    controlsRef.current = null;

    try { readerRef.current?.reset(); } catch { /* reader may already be reset */ }
    readerRef.current = null;

    const video = videoRef.current;
    if (video) {
      try { video.pause(); } catch { /* ignore */ }
      const stream = video.srcObject;
      if (stream && typeof stream.getTracks === 'function') {
        stream.getTracks().forEach((track) => track.stop());
      }
      video.srcObject = null;
    }

    setCameraOn(false);
    setCameraStarting(false);
  }, []);

  useEffect(() => {
    const onVisibility=()=>{if(document.visibilityState==='hidden')stopCamera();};
    const onPageHide=()=>stopCamera();
    document.addEventListener('visibilitychange',onVisibility);
    window.addEventListener('pagehide',onPageHide);
    return ()=>{document.removeEventListener('visibilitychange',onVisibility);window.removeEventListener('pagehide',onPageHide);};
  },[stopCamera]);

  useEffect(() => () => {
    cameraSessionRef.current += 1;
    try { controlsRef.current?.stop(); } catch { /* component is unmounting */ }
    try { readerRef.current?.reset(); } catch { /* component is unmounting */ }
    const stream = videoRef.current?.srcObject;
    if (stream && typeof stream.getTracks === 'function') {
      stream.getTracks().forEach((track) => track.stop());
    }
  }, []);

  async function switchCamera(){const next=cameraFacing==='environment'?'user':'environment';setCameraFacing(next);await startCamera(next);}

  function explainCameraError(error) {
    const name = error?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Camera permission was denied. Allow camera access for this site in your browser settings, then try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No camera was found. Connect a webcam, or use a USB QR scanner and the code box below.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'The camera is already being used by another app. Close other camera apps and try again.';
    }
    if (name === 'OverconstrainedError') {
      return 'The selected camera cannot use the requested settings. Try another camera or browser.';
    }
    return `Camera could not start: ${error?.message || 'Unknown camera error'}. Use localhost or HTTPS and allow camera permission.`;
  }

  async function startCamera(facing = cameraFacing) {
    setCameraError('');

    if (!window.isSecureContext) {
      setCameraError('Camera access is blocked because this page is not in a secure context. Open the system through http://localhost/rotc/ or use an HTTPS address.');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('This browser does not provide camera access. Update your browser or use a USB QR scanner and the code box below.');
      return;
    }

    if (!scheduleId) {
      setCameraError('Select a training schedule before starting the camera scanner.');
      return;
    }

    stopCamera();
    const sessionId = cameraSessionRef.current;
    setCameraStarting(true);
    setCameraOn(true);

    try {
      // Let React render the video element before ZXing requests the camera.
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      const video = videoRef.current;
      if (!video) throw new Error('The camera preview could not be created. Close the scanner and try again.');
      if (sessionId !== cameraSessionRef.current) return;

      // Poll at 50 ms for responsive automatic QR capture. The camera stays
      // active so the next cadet can scan without pressing another button.
      const reader = new BrowserQRCodeReader(undefined, {
        delayBetweenScanAttempts: 50,
        delayBetweenScanSuccess: 100,
      });
      readerRef.current = reader;

      const controls = await reader.decodeFromConstraints(
        {
          audio: false,
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30, max: 60 },
          },
        },
        video,
        (scanResult, scanError) => {
          if (sessionId !== cameraSessionRef.current) return;
          const now = Date.now();

          if (!scanResult) {
            // Rearm the scanner after the QR has been absent from the camera
            // for a short interval. A code held in view cannot repeatedly fire.
            if (lastScan.current.code && now - lastScan.current.lastSeen > 2500) {
              lastScan.current = { code: '', lastSeen: 0 };
            }
            return;
          }

          const scannedValue = scanResult.getText()?.trim();
          if (!scannedValue || scanInFlightRef.current) return;

          // Refresh the lock on every successful decode of the same visible QR.
          // A different cadet's QR is accepted immediately.
          if (scannedValue === lastScan.current.code) {
            lastScan.current.lastSeen = now;
            return;
          }

          lastScan.current = { code: scannedValue, lastSeen: now };
          submitCode(scannedValue);
        }
      );

      if (sessionId !== cameraSessionRef.current) {
        controls.stop();
        return;
      }

      controlsRef.current = controls;
      setCameraStarting(false);
      setCameraOn(true);
    } catch (error) {
      if (sessionId !== cameraSessionRef.current) return;
      stopCamera();
      setCameraError(explainCameraError(error));
    }
  }

  function mark(cadet, status) {
    setActionDialog({ type: 'prompt', title: 'Set attendance status',
      message: `Why are you setting ${cadet.first_name} ${cadet.last_name} to ${status}? This note is kept in the attendance audit history.`,
      inputLabel: 'Correction reason (at least 5 characters)', minLength: 5,
      onConfirm: async (reason) => {
        try {
          const result = await api('attendance.php?action=mark', 'POST', { schedule_id: Number(scheduleId), cadet_id: cadet.cadet_id, status, reason });
          notify('success', result.message || `Attendance set to ${status}.`);
          loadRoster();
        } catch (err) { handleError(err); }
      },
    });
  }

  async function markEvent(cadet, direction) {
    try {
      const res = await api('attendance.php?action=event', 'POST', {
        schedule_id: Number(scheduleId),
        cadet_id: cadet.cadet_id,
        direction,
      });
      setResult({ type: 'success', message: res.message, cadet: { name: `${cadet.first_name} ${cadet.last_name}`, student_id: cadet.student_id, platoon_name: cadet.platoon_name }, eventType: res.event_type, recordedAt: res.recorded_at });
      loadRoster();
    } catch (err) { handleError(err); }
  }


  const count = (status) => roster.filter((r) => r.status === status).length;
  const notYet = roster.filter((r) => !r.status).length;
  const current = schedules.find((s) => String(s.schedule_id) === scheduleId);
  const windowState = getAttendanceWindow(current);
  const showOfflineControls = attendanceOfficer;
  const panelStyle=panelPosition?{left:panelPosition.left,top:panelPosition.top,right:'auto'}:undefined;
  function beginPanelDrag(event){if(event.target.closest('button'))return;const node=resultRef.current;if(!node)return;const rect=node.getBoundingClientRect();panelDragRef.current={pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,left:rect.left,top:rect.top};event.currentTarget.setPointerCapture?.(event.pointerId);}
  function movePanelDrag(event){const drag=panelDragRef.current;if(!drag||drag.pointerId!==event.pointerId)return;const node=resultRef.current;if(!node)return;setPanelPosition({left:Math.max(8,Math.min(drag.left+event.clientX-drag.startX,window.innerWidth-node.offsetWidth-8)),top:Math.max(8,Math.min(drag.top+event.clientY-drag.startY,window.innerHeight-node.offsetHeight-8))});}
  function endPanelDrag(){panelDragRef.current=null;}

  return (
    <div className="stack tac-view tac-scanner-view">
      <PageHead title="QR attendance">{attendanceOfficer ? `Assigned platoon: ${platoonName || 'Pending assignment'}. Only cadets in this platoon can be scanned.` : 'Scan cadet QR codes for an open training session. Open or close sessions from Training sessions.'}</PageHead>

      {showOfflineControls && <div className={`notice ${online ? 'notice-success' : 'notice-warning'}`} role="status">
        <div><strong>{online ? 'Online' : 'Offline mode'}</strong><p>{online ? (offlineReady ? `Offline roster ready: ${offlineCadetCount} cadet QR codes cached.` : 'Connect to the server and prepare this session before going offline.') : (offlineReady ? `Offline scanning ready. ${offlineCadetCount} cadet QR codes are available on this device.` : 'No offline roster is available. Reconnect and prepare the session first.')}</p></div>
        <div className="notice-actions"><span className="caption-4">{syncing ? 'Syncing…' : `${pendingSyncCount} pending${failedSyncCount ? ` · ${failedSyncCount} need review` : ''}`}</span>{online && <button type="button" className="btn btn-secondary btn-sm" onClick={syncPendingAttendance} disabled={syncing || pendingSyncCount === 0}>{syncing ? 'Syncing' : 'Sync now'}</button>}</div>
      </div>}{failedQueue.length > 0 && <Notice type="warn" title="Offline scans need review">{failedQueue.slice(0, 5).map((item) => <p key={item.request_id}>Cadet #{item.cadet_id} · {item.direction}: {item.error || 'The server rejected this scan.'}</p>)}{failedQueue.length > 5 && <p>{failedQueue.length - 5} more records need review.</p>}{online && <button type="button" className="btn btn-secondary btn-sm" onClick={retryFailedAttendance} disabled={syncing}>Retry after resolving the issue</button>}</Notice>}

      {result && <section ref={resultRef} tabIndex={-1} style={panelStyle} className={`scan-verification scan-verification-${result.type} scan-verification-code-${result.code||'normal'} ${panelMinimized?'is-minimized':''}`} role={result.type === 'error' ? 'alert' : 'status'} aria-live={result.type === 'error' ? 'assertive' : 'polite'} aria-atomic="true">
        <div className="scan-verification-main scan-verification-drag-handle" onPointerDown={beginPanelDrag} onPointerMove={movePanelDrag} onPointerUp={endPanelDrag} onPointerCancel={endPanelDrag}>
          <div className="scan-verification-icon"><Icon name={result.type === 'error' ? 'warning' : result.type === 'info' ? 'info' : 'checkCircle'} size={26} weight="fill" /></div>
          <div className="scan-verification-copy">
            <span className="scan-verification-kicker">{result.qrVerified
              ? (result.pendingSync ? 'QR VERIFIED · PENDING SYNC' : result.duplicate ? 'QR VERIFIED · DUPLICATE IGNORED' : result.attendanceRecorded ? `QR VERIFIED · ${result.eventType || result.attemptedDirection || mode} RECORDED` : 'QR VERIFIED · ATTENDANCE NOT RECORDED')
              : 'QR SCAN NOT VERIFIED'}</span>
            <strong>{result.code==='wrong_platoon'?'Wrong Platoon':result.code==='auth_error'||result.code==='server_error'?'Server/Auth Error':result.code==='offline_sync_conflict'?'Offline Sync Conflict':result.cadet?.name || (result.cadet ? [result.cadet.first_name, result.cadet.middle_name, result.cadet.last_name].filter(Boolean).join(' ') : '') || (result.type === 'error' ? 'Scan needs attention' : 'Attendance scan')}</strong>
            {result.cadet && <span className="scan-verification-id">{result.cadet.student_id || 'Student ID unavailable'} · {result.cadet.formation_name || 'General'} / {result.cadet.platoon_name || 'No platoon'}</span>}
          </div>
          <div className="scan-verification-meta">
            {(result.eventType || result.attemptedDirection) && <span className={`scan-verification-direction direction-${String(result.eventType || result.attemptedDirection).toLowerCase()}`}>{result.eventType || result.attemptedDirection}</span>}
            {result.recordedAt && <time>{formatTime(String(result.recordedAt).split(' ').pop())}</time>}
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => setPanelMinimized(v=>!v)} aria-label={panelMinimized?'Expand scan result':'Minimize scan result'}>{panelMinimized?'Expand':'Minimize'}</button>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => setResult(null)} aria-label="Dismiss scan verification">Dismiss</button>
          </div>
        </div>
        {!panelMinimized && <><p className="scan-verification-session">Active session: {current?.activity_name || 'No training session selected'}{current?.training_date ? ` · ${formatDate(current.training_date)}` : ''}{current?.start_time ? ` · ${formatTime(current.start_time)}–${formatTime(current.end_time)}` : ''}</p><p className="scan-verification-message">{result.message}</p>
        {result.windowClosed && <p className="scan-verification-guidance">The server did not save an attendance event because this attempt was outside the configured attendance window: <strong>{windowState.range || 'not available'}</strong>. The QR identity result is shown separately above. Ask Admin / S1 to check the selected session or select the correct session. The scanner will not bypass the attendance time rule.</p>}
        {result.offline && <p className="scan-verification-guidance">This scan is saved on this device. It is not part of the central attendance register until the server accepts synchronization.</p>}
        {result.cadet && <div className="scan-verification-person">
          {result.photoPath && !photoLoadFailed ? <img src={resolveCadetPhotoUrl(result.photoPath, result.cadet?.cadet_id)} alt={`Photo of ${result.cadet.name || result.cadet.student_id}`} onError={() => setPhotoLoadFailed(true)} /> : <div className="scan-verification-photo-fallback">{result.photoPath ? 'Photo unavailable' : 'No ID photo saved'}</div>}
          <div><span>Photo status</span><small>{photoLoadFailed ? 'Saved photo could not be loaded from the server' : result.photoPath ? 'Protected cadet photo available' : 'No ID photo saved for this cadet'}</small></div>
        </div>}
        {result.type === 'error' && /QR code not recognized|QR token not recognized/i.test(result.message || '') && <div className="scan-qr-help"><p>Use the permanent QR code assigned to this cadet. Scanning never refreshes or replaces a QR token. If the card is damaged or the code is not recognized, ask Admin / S1 to verify the cadet record.</p>{canManageCadets && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { stopCamera(); goto?.('cadets'); }}>Open Cadets to view permanent QR</button>}</div>}</>}
      </section>}

      <div className="split station">
        <section className="panel side-panel">
          <div className="panel-head"><h2 className="title-3">Scan station</h2></div>
          <div className="panel-body">
            <div className="field">
              <label htmlFor="sch">Training activity</label>
              <select id="sch" value={scheduleId} onChange={(event) => setScheduleId(event.target.value)}>
                {schedules.filter((s) => s.session_status === 'Open').length === 0 && <option value="">No open sessions — open one in Training sessions</option>}
                {schedules.filter((s) => s.session_status === 'Open').map((s) => (
                  <option key={s.schedule_id} value={s.schedule_id}>
                    {formatDate(s.training_date)}, {s.activity_name} ({s.platoon_label || 'All active cadets'})
                  </option>
                ))}
              </select>
              {current && <p className="field-help">{formatTime(current.start_time)}–{formatTime(current.end_time)} · {current.platoon_label || 'All active cadets'} · {current.grace_minutes} minute grace period.</p>}
              {current && <div className={`attendance-window attendance-window-${windowState.state}`} role="status"><span>Attendance window · {windowState.label}</span><strong>{windowState.range || 'Check session settings'}</strong>{windowState.state === 'closed' && <small>QR identity can still be verified, but attendance will not be recorded outside this period.</small>}{windowState.state === 'upcoming' && <small>You may prepare the scanner now. Attendance recording starts when the window opens.</small>}</div>}
              {attendanceOfficer && <button type="button" className="btn btn-secondary btn-block" onClick={refreshOfflineReadiness} disabled={!online || !scheduleId}>Prepare this session for offline scanning</button>}
            </div>

            <div className="field">
              <label htmlFor="md">Attendance action</label>
              <select id="md" value={mode} onChange={(event) => setMode(event.target.value)}>
                <option value="IN">Record IN</option>
                <option value="OUT">Record OUT</option>
              </select>
              <p className="field-help">Each cadet may record one IN and one OUT per session. Select IN for arrival and OUT for departure. Duplicate or out-of-order scans are rejected.</p>
            </div>

            {cameraOn ? (
              <div className="camera tac-scanner-frame">
                <video ref={videoRef} muted playsInline autoPlay />
                <span className="tac-scanner-laser" aria-hidden="true" />
                <p className="field-help" style={{ margin: '8px 0' }}>Automatic scanning is active. Keep the selected IN or OUT mode correct. Each cadet gets one IN and one OUT per session.</p>
                <div className="row-actions"><button type="button" className="btn btn-secondary btn-block" onClick={switchCamera}>Switch camera</button><button type="button" className="btn btn-secondary btn-block" onClick={stopCamera}>Stop camera</button></div>
              </div>
            ) : (
              <button type="button" className="btn btn-secondary btn-block" onClick={startCamera} disabled={cameraStarting}>
                <Icon name="camera" size={18} />{cameraStarting ? 'Starting camera' : 'Start camera scanner'}
              </button>
            )}

            {cameraError && <Notice type="error" className="in-panel">{cameraError}</Notice>}

            <form onSubmit={onSubmit} className="scan-form">
              <div className="field">
                <label htmlFor="code">QR code value</label>
                <input id="code" ref={codeInputRef} value={code} onChange={(event) => setCode(event.target.value)} placeholder="Scan or type, then press Enter" autoComplete="off" autoCorrect="off" spellCheck={false} inputMode={attendanceOfficer&&!manualKeyboard?'none':'text'} className="mono" />
                <p className="field-help">For USB/Bluetooth keyboard-mode scanners or manual entry. Tablet keyboard is suppressed during HID scanning.</p>
                {attendanceOfficer && <button type="button" className="btn btn-quiet btn-sm" onClick={()=>{setManualKeyboard(v=>!v);requestAnimationFrame(()=>codeInputRef.current?.focus?.({preventScroll:true}));}}>{manualKeyboard?'Use HID scanner mode':'Type manually'}</button>}
              </div>
              <button className="btn btn-primary btn-block" disabled={!scheduleId}>Record {mode}</button>
            </form>

          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="title-3">{online ? 'Attendance sheet' : 'Cached attendance roster'}</h2>
              <p className="caption-5">{online ? 'Cadets expected for the selected activity' : 'Offline records are pending sync and are not included in server totals yet.'}</p>
            </div>
            {current && <span className="tag tag-open">Session open</span>}
          </div>

          {online && <div className="tally">
            <span className="status-present status"><Icon name="checkCircle" size={16} weight="fill" />Present <span className="mono">{count('Present')}</span></span>
            <span className="status-late status"><Icon name="clock" size={16} weight="fill" />Late <span className="mono">{count('Late')}</span></span>
            <span className="status-absent status"><Icon name="close" size={16} weight="fill" />Absent <span className="mono">{count('Absent')}</span></span>
            <span className="status-none status"><Icon name="flag" size={16}/>Excused <span className="mono">{count('Excused')}</span></span>
            <span className="status-none status"><Icon name="minus" size={16} />Not yet <span className="mono">{notYet}</span></span>
          </div>}

          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Cadet</th><th>Status</th><th>Last IN or OUT</th><th className="num">Events</th>{!attendanceOfficer && <><th>Log by hand</th><th>Set status</th></>}</tr>
              </thead>
              <tbody>
                {roster.length === 0 && <tr><td colSpan={attendanceOfficer ? 4 : 6}><Empty title="No cadets expected for this activity">{Number(current?.roster_count || 0) === 0 ? 'The selected session currently has zero eligible cadets in its saved roster. Admin / S1 should check the session platoon selection and the cadets’ active platoon assignments, then reopen or update the session roster.' : 'The session reports eligible cadets, but none were returned to this attendance station. Refresh the page and ask Admin / S1 to check the saved roster and assigned platoon.'}</Empty></td></tr>}
                {roster.map((r) => (
                  <tr key={r.cadet_id}>
                    <td data-label="Cadet" data-card-wide><span className="primary">{r.last_name}, {r.first_name}</span><span className="secondary"><span className="mono">{r.student_id}</span>{r.platoon_name ? `, ${r.formation_name || 'General'} / ${r.platoon_name}` : ''}</span></td>
                    <td data-label="Status">{r.offline_cached ? <span className="status-none status">Offline snapshot</span> : <Status value={r.status} />}</td>
                    <td data-label="Last IN or OUT">{r.last_event ? <><Status value={r.last_event} /><span className="secondary mono">{formatDateTime(r.last_event_at)}</span></> : <span className="muted">No scan yet</span>}</td>
                    <td data-label="Events" data-card-wide className="num mono-cell">{Number(r.event_count || 0)}</td>
                    {!attendanceOfficer && <td data-label="Log IN or OUT" data-card-wide>
                      <div className="segmented marks" role="group" aria-label={`Log IN or OUT for ${r.first_name} ${r.last_name}`}>
                        <button type="button" aria-pressed="false" disabled={r.last_event === 'IN'} onClick={() => markEvent(r, 'IN')} title="Log IN by hand">IN</button>
                        <button type="button" aria-pressed="false" disabled={!r.last_event || r.last_event !== 'IN'} onClick={() => markEvent(r, 'OUT')} title="Log OUT by hand">OUT</button>
                      </div>
                    </td>}
                    {!attendanceOfficer && <td data-label="Set status" data-card-wide>
                      <div className="segmented marks" role="group" aria-label={`Set status for ${r.first_name} ${r.last_name}`}>
                        {['Present', 'Late', 'Absent', 'Excused'].map((status) => (
                          <button
                            key={status}
                            type="button"
                            title={status}
                            aria-label={status}
                            aria-pressed={r.status === status}
                            className={`m-${status.toLowerCase()}`}
                            onClick={() => mark(r, status)}
                          >
                            {status[0]}
                          </button>
                        ))}
                      </div>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <ActionDialog dialog={actionDialog} onClose={() => setActionDialog(null)} />
    </div>
  );
}

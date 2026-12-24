const DB_NAME = 'adssu-rotc-offline-v53';
const DB_VERSION = 1;
const ROSTERS = 'rosters';
const QUEUE = 'queue';
const META = 'meta';
const MAX_OFFLINE_AGE_MS = 24 * 60 * 60 * 1000;

function validUserId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('A valid signed-in Attendance Officer account is required for offline storage.');
  return id;
}
export const OFFLINE_PHOTO_CACHE = 'adssu-rotc-v53-shell-2-photos';

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('This browser does not support offline storage.'));
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ROSTERS)) db.createObjectStore(ROSTERS, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(QUEUE)) db.createObjectStore(QUEUE, { keyPath: 'request_id' });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open offline storage.'));
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Offline storage request failed.'));
  });
}

async function transaction(storeNames, mode, work) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    let result;
    try { result = work(tx); } catch (error) { reject(error); db.close(); return; }
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error('Offline storage transaction failed.')); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error('Offline storage transaction was cancelled.')); };
  });
}

export async function cacheOfflineSessions(sessions, userId) {
  const actor = validUserId(userId);
  const safe = (sessions || []).filter((s) => s.session_status === 'Open').map((s) => ({ ...s }));
  return transaction([META], 'readwrite', (tx) => tx.objectStore(META).put({ key: `sessions:${actor}`, user_id:actor, value:safe, saved_at:Date.now() }));
}

export async function readOfflineSessions(userId) {
  const actor = validUserId(userId);
  const db = await openDb();
  const tx = db.transaction([META], 'readonly');
  const row = await requestResult(tx.objectStore(META).get(`sessions:${actor}`));
  db.close();
  if (!row?.value || Number(row.user_id)!==actor || Date.now()-Number(row.saved_at||0)>MAX_OFFLINE_AGE_MS) return [];
  return row.value;
}

export async function cacheOfflineRoster(sessionId, rows, userId) {
  const actor = validUserId(userId);
  const sid = Number(sessionId);
  if (!Number.isSafeInteger(sid) || sid<=0) throw new Error('A valid training session is required for offline roster caching.');
  const db = await openDb();
  const eligible = (rows || []).filter((row) => row.qr_hash && /^[a-f0-9]{64}$/i.test(row.qr_hash));
  return new Promise((resolve,reject)=>{
    const tx=db.transaction([ROSTERS],'readwrite');
    const store=tx.objectStore(ROSTERS);
    const all=store.getAll();
    let savedCount=0;
    all.onsuccess=()=>{
      for(const existing of all.result||[]) if(Number(existing.user_id)===actor&&Number(existing.session_id)===sid) store.delete(existing.key);
      for(const row of eligible){
        store.put({key:`${actor}:${sid}:${Number(row.cadet_id)}`,user_id:actor,session_id:sid,cadet_id:Number(row.cadet_id),
          qr_hash:String(row.qr_hash).toLowerCase(),student_id:row.student_id,first_name:row.first_name,middle_name:row.middle_name,
          last_name:row.last_name,platoon_name:row.platoon_name,formation_name:row.formation_name,photo_path:row.photo_path||null,
          last_event:row.last_event||null,last_event_at:row.last_event_at||null,cached_at:Date.now()});
        savedCount+=1;
      }
    };
    tx.oncomplete=()=>{db.close();resolve(savedCount);};
    tx.onerror=()=>{db.close();reject(tx.error||new Error('Could not update the offline cadet roster.'));};
    tx.onabort=()=>{db.close();reject(tx.error||new Error('The offline roster update was cancelled.'));};
  });
}


async function sha256Hex(value) {
  if (!crypto?.subtle) throw new Error('Secure QR verification is unavailable in this browser context. Open the app over HTTPS or localhost.');
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
}

export async function countOfflineRoster(sessionId,userId) {
  const actor=validUserId(userId);
  const db=await openDb();const tx=db.transaction([ROSTERS],'readonly');
  const rows=await requestResult(tx.objectStore(ROSTERS).getAll());db.close();
  const now=Date.now();
  return rows.filter(row=>Number(row.user_id)===actor&&row.session_id===Number(sessionId)&&now-Number(row.cached_at||0)<=MAX_OFFLINE_AGE_MS).length;
}

export async function readOfflineRoster(sessionId,userId) {
  const actor=validUserId(userId);
  const db=await openDb();const tx=db.transaction([ROSTERS],'readonly');
  const rows=await requestResult(tx.objectStore(ROSTERS).getAll());db.close();
  const now=Date.now();
  return rows.filter(row=>Number(row.user_id)===actor&&row.session_id===Number(sessionId)&&now-Number(row.cached_at||0)<=MAX_OFFLINE_AGE_MS).map(row=>({
    cadet_id:row.cadet_id,student_id:row.student_id,first_name:row.first_name,middle_name:row.middle_name,last_name:row.last_name,
    platoon_name:row.platoon_name,formation_name:row.formation_name,status:null,event_count:0,last_event:row.last_event||null,
    last_event_at:row.last_event_at||null,photo_path:row.photo_path,offline_cached:true
  }));
}

export async function findOfflineCadet(sessionId,qrValue,userId) {
  const actor=validUserId(userId);
  const hash=await sha256Hex(qrValue.trim());
  const db=await openDb();const tx=db.transaction([ROSTERS],'readonly');
  const rows=await requestResult(tx.objectStore(ROSTERS).getAll());db.close();
  const now=Date.now();
  return rows.find(row=>Number(row.user_id)===actor&&row.session_id===Number(sessionId)&&row.qr_hash===hash&&now-Number(row.cached_at||0)<=MAX_OFFLINE_AGE_MS)||null;
}


export async function enqueueOfflineScan({ sessionId,cadet,direction,recordedAt,officerId,userId }) {
  const sid = Number(sessionId);
  const cid = Number(cadet?.cadet_id);
  const actor = validUserId(userId ?? officerId);
  const time = new Date(recordedAt);
  if (!Number.isSafeInteger(sid) || sid <= 0 || !Number.isSafeInteger(cid) || cid <= 0 || !Number.isSafeInteger(actor) || actor <= 0) {
    throw new Error('The offline attendance record is missing a valid session, cadet, or officer identifier.');
  }
  if (!['IN', 'OUT'].includes(direction)) throw new Error('Choose an explicit attendance action: IN or OUT.');
  if (!/^[a-f0-9]{64}$/i.test(String(cadet?.qr_hash || ''))) throw new Error('The cached permanent QR verification hash is invalid. Prepare this session again while online.');
  if (Number.isNaN(time.getTime())) throw new Error('The device did not provide a valid attendance timestamp.');
  if (!window.crypto?.randomUUID) throw new Error('This browser cannot create secure offline scan IDs. Update the browser before using offline attendance.');
  const requestId = window.crypto.randomUUID();
  const item = {
    request_id: requestId,
    session_id: sid,
    schedule_id: sid,
    cadet_id: cid,
    user_id: actor,
    officer_id: actor,
    qr_hash: String(cadet.qr_hash).toLowerCase(),
    direction,
    recorded_at: recordedAt,
    status: 'pending',
    created_at: Date.now(),
    error: null,
  };
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([QUEUE], 'readwrite');
    const store = tx.objectStore(QUEUE);
    const get = store.getAll();
    let outcome = null;
    let validationError = null;
    get.onsuccess = () => {
      try {
        const history = get.result || [];
        const previous = history
          .filter((entry) => entry.session_id === sid && entry.cadet_id === cid && entry.status !== 'failed')
          .sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime())[0];
        const baselineAt = cadet.last_event_at ? new Date(cadet.last_event_at).getTime() : 0;
        const previousAt = previous ? new Date(previous.recorded_at).getTime() : baselineAt;
        const previousDirection = previous && new Date(previous.recorded_at).getTime() >= baselineAt ? previous.direction : cadet.last_event;
        const age = previousAt ? time.getTime() - previousAt : Infinity;
        if (previousDirection === direction && age >= 0 && age <= 120000) {
          outcome = { duplicate: true, item: previous || { recorded_at: cadet.last_event_at, direction: cadet.last_event } };
          return;
        }
        if (direction === 'IN' && previousDirection === 'IN') throw new Error('This cadet is already checked IN. Record OUT before another IN.');
        if (direction === 'OUT' && previousDirection !== 'IN') throw new Error('This cadet must be checked IN before recording OUT.');
        store.add(item);
        outcome = { duplicate: false, item };
      } catch (error) {
        validationError = error;
        try { tx.abort(); } catch { /* transaction may already be inactive */ }
      }
    };
    tx.oncomplete = () => { db.close(); resolve(outcome || { duplicate: false, item }); };
    tx.onerror = () => { db.close(); reject(validationError || tx.error || new Error('The offline attendance record could not be saved.')); };
    tx.onabort = () => { db.close(); reject(validationError || tx.error || new Error('The offline attendance save was cancelled.')); };
  });
}

export async function listOfflineQueue(userId) {
  const actor=validUserId(userId);
  const db=await openDb();const tx=db.transaction([QUEUE],'readonly');
  const rows=await requestResult(tx.objectStore(QUEUE).getAll());db.close();
  return rows.filter(row=>Number(row.user_id)===actor).sort((a,b)=>a.created_at-b.created_at);
}

export async function updateOfflineQueueItem(requestId,userId,changes) {
  const actor=validUserId(userId);
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction([QUEUE],'readwrite');const store=tx.objectStore(QUEUE);const get=store.get(requestId);
    let denied=false;
    get.onsuccess=()=>{
      const row=get.result;
      if(row&&Number(row.user_id)===actor) store.put({...row,...changes,user_id:actor,updated_at:Date.now()});
      else denied=true;
    };
    tx.oncomplete=()=>{db.close();if(denied)reject(new Error('This offline attendance record belongs to another officer account.'));else resolve();};
    tx.onerror=()=>{db.close();reject(tx.error||new Error('Could not update the offline attendance queue.'));};
    tx.onabort=()=>{db.close();reject(tx.error||new Error('The offline queue update was cancelled.'));};
  });
}


export async function saveOfflineIdentity(user) {
  if (!user || user.role !== 'attendance_officer' || user.must_change_password || !Number.isInteger(Number(user.user_id)) || !Number.isInteger(Number(user.platoon_id))) return;
  const allowed = {
    user_id: Number(user.user_id),
    name: user.name,
    role: 'attendance_officer',
    station_id: user.station_id ?? null,
    station_name: user.station_name ?? null,
    platoon_id: Number(user.platoon_id),
    platoon_name: user.platoon_name ?? null,
    must_change_password: false,
    valid_until: Date.now() + (12 * 60 * 60 * 1000),
  };
  return transaction([META], 'readwrite', (tx) => tx.objectStore(META).put({ key: 'offline_user', value: allowed }));
}

export async function readOfflineIdentity() {
  const db = await openDb();
  const tx = db.transaction([META], 'readonly');
  const row = await requestResult(tx.objectStore(META).get('offline_user'));
  db.close();
  if (!row?.value || row.value.valid_until < Date.now() || row.value.role !== 'attendance_officer' || !Number.isInteger(Number(row.value.user_id)) || !Number.isInteger(Number(row.value.platoon_id))) return null;
  return row.value;
}

export async function clearOfflineIdentity() {
  return transaction([META], 'readwrite', (tx) => tx.objectStore(META).delete('offline_user'));
}

// Remove cached roster/profile details on logout while retaining queued scans.
// The queue contains only the identifiers and integrity data needed for sync.
export async function clearOfflineRosterCache(userId) {
  const actor=validUserId(userId);
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction([ROSTERS,META],'readwrite');
    const rosterStore=tx.objectStore(ROSTERS);const all=rosterStore.getAll();
    all.onsuccess=()=>{for(const row of all.result||[])if(Number(row.user_id)===actor)rosterStore.delete(row.key);};
    const metaStore=tx.objectStore(META);
    const sessions=metaStore.get(`sessions:${actor}`);
    sessions.onsuccess=()=>{if(sessions.result)metaStore.delete(`sessions:${actor}`);};
    const identity=metaStore.get('offline_user');
    identity.onsuccess=()=>{if(Number(identity.result?.value?.user_id)===actor)metaStore.delete('offline_user');};
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onerror=()=>{db.close();reject(tx.error||new Error('Could not clear this officer offline cache.'));};
    tx.onabort=()=>{db.close();reject(tx.error||new Error('Offline cache cleanup was cancelled.'));};
  });
}


export async function clearOfflineRosterCache() {
  return transaction([ROSTERS, META], 'readwrite', (tx) => {
    tx.objectStore(ROSTERS).clear();
    tx.objectStore(META).delete('sessions');
    tx.objectStore(META).delete('offline_user');
  });
}

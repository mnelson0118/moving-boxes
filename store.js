// Saves everything on the phone first, then syncs to Firebase when online.
(() => {
const $ = i => document.getElementById(i);
const idb = new Promise((ok, no) => { const r = indexedDB.open('moving-boxes', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = async (mode, f) => { const d = await idb; return new Promise((ok, no) => { const t = d.transaction('kv', mode), r = f(t.objectStore('kv')); t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error); }); };
const kget = k => tx('readonly', s => s.get(k)), kset = (k, v) => tx('readwrite', s => s.put(v, k)), kclear = () => tx('readwrite', s => s.clear());

let fdb, auth, view = {}, server = null, outbox = [], connected = false, flushing = false, listener = null, readyDb;
const dbReady = new Promise(r => readyDb = r);
const note = t => { const e = $('sync'); e.textContent = t; e.hidden = !t; };
const status = () => note(outbox.length ? `${outbox.length} change${outbox.length > 1 ? 's' : ''} waiting to sync${connected ? '' : ' (offline)'}` : '');

const apply = (m, o) => {
  if (o.t === 'put') m[o.id] = o.data;
  else if (o.t === 'update') { if (m[o.id]) m[o.id] = { ...m[o.id], ...o.data }; }
  else if (o.t === 'delete') delete m[o.id];
};
const fire = () => listener && listener({ docs: Object.values(view).map(d => ({ data: () => d })), metadata: { fromCache: server === null && !Object.keys(view).length } });
function rebuild() {
  if (server !== null) { view = { ...server }; outbox.forEach(o => apply(view, o)); }
  kset('boxes', view); fire(); status();
}
async function push(o) {
  apply(view, o); outbox.push(o);
  await kset('outbox', outbox); await kset('boxes', view);
  fire(); status(); flush();
}
async function send(o) {
  const box = fdb.ref('boxes/' + o.id);
  if (o.t === 'photo') await fdb.ref('photos/' + o.id).set(await kget('ph:' + o.id));
  else if (o.t === 'photodel') await fdb.ref('photos/' + o.id).remove();
  else if (o.t === 'delete') await box.remove();
  else if (o.t === 'update') await box.transaction(c => c === null ? c : { ...c, ...o.data }, undefined, false);
  else if (o.force) await box.set(o.data);
  else {
    // Never overwrite a box another phone made with the same number: move to the next free one.
    const r = await box.transaction(c => c && c.created !== o.data.created ? undefined : o.data, undefined, false);
    if (!r.committed) {
      const all = (await fdb.ref('boxes').get()).val() || {};
      const old = o.id, n = Math.max(0, ...Object.values(all).map(b => b.n), ...Object.values(view).map(b => b.n)) + 1;
      o.id = 'b' + n; o.data = { ...o.data, n, printed: false };
      outbox.forEach(x => { if (x !== o && x.id === old) { x.id = o.id; if (x.data && x.data.n) x.data.n = n; } });
      $('moved').textContent = `Box ${old.slice(1)} already existed, so yours is now box ${n}. Label it ${n}.`; $('moved').hidden = false;
      if (location.hash === '#box-' + old.slice(1)) location.hash = 'box-' + n;
      return send(o);
    }
  }
}
async function flush() {
  if (flushing || !connected) return;
  flushing = true;
  try {
    while (outbox.length && connected) {
      await send(outbox[0]);
      outbox.shift(); await kset('outbox', outbox); status();
    }
  } catch (e) {
    note("Couldn't sync yet. Your changes are safe on this phone.");
    setTimeout(flush, 15000);
  }
  flushing = false;
  if (!outbox.length) rebuild();
}

const db = {
  collection: () => ({ onSnapshot: f => { listener = f; fire(); } }),
  doc: path => {
    const id = path.split('/')[1];
    return {
      get: async () => ({ exists: !!view[id], data: () => view[id] }),
      acquire: async () => ({ acquired: true }),
      set: d => push({ t: 'put', id, data: d }),
      update: d => push({ t: 'update', id, data: d }),
      delete: () => push({ t: 'delete', id })
    };
  }
};

const dataUrl = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
const assets = {
  upload: async blob => {
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
    await kset('ph:' + id, await dataUrl(blob)); await push({ t: 'photo', id });
    return { id };
  },
  delete: id => push({ t: 'photodel', id })
};

// Any <img data-ph="id"> gets its picture from the phone, or from Firebase the first time.
async function fill(img) {
  const id = img.dataset.ph; if (!id) return;
  let u = await kget('ph:' + id);
  if (!u && fdb && connected) { u = (await fdb.ref('photos/' + id).get()).val(); if (u) await kset('ph:' + id, u); }
  if (u && img.dataset.ph === id && img.getAttribute('src') !== u) img.src = u;
}
const fillAll = () => document.querySelectorAll('img[data-ph]').forEach(i => fill(i).catch(() => {}));
new MutationObserver(fillAll).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ph'] });

const downloads = {
  save: async ({ filename, data }) => {
    const blob = data instanceof Blob ? data : new Blob([data], { type: filename.endsWith('.csv') ? 'text/csv' : 'application/octet-stream' });
    const file = new File([blob], filename, { type: blob.type });
    if (/iP(hone|ad|od)/.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; }
      catch (e) { if (e.name === 'AbortError') throw { code: 'declined' }; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
};

async function importBackup(file) {
  if (server === null) throw new Error('Connect to the internet first, then import.');
  const { boxes, photos } = JSON.parse(await file.text());
  let added = 0, kept = 0;
  for (const b of boxes) {
    if (!Number.isInteger(b.n)) continue;
    const id = 'b' + b.n, have = view[id];
    if (have && (have.updated || 0) >= (b.updated || 0)) { kept++; continue; }
    for (const p of b.photos || []) if (/^[a-f0-9]{32}$/.test(p) && /^data:image\//.test(photos[p] || '')) { await kset('ph:' + p, photos[p]); await push({ t: 'photo', id: p }); }
    await push({ t: 'put', id, data: b, force: true }); added++;
  }
  return { added, kept };
}

function gate(msg, form) { $('gate').hidden = false; $('app').hidden = true; $('gmsg').textContent = msg; $('login').hidden = !form; }
function open() { $('gate').hidden = true; $('app').hidden = false; readyDb(db); }

async function start() {
  const c = window.FIREBASE_CONFIG;
  if (!c || !c.apiKey || !c.databaseURL) return gate('Almost there: add your Firebase settings to firebase-config.js, then reload.', false);
  view = (await kget('boxes')) || {}; outbox = (await kget('outbox')) || [];
  firebase.initializeApp(c); auth = firebase.auth(); fdb = firebase.database();
  let watching = false;
  auth.onAuthStateChanged(async user => {
    $('who').hidden = $('tools').hidden = !user;
    if (!user) return gate('Sign in to see your boxes.', true);
    let member = await kget('member:' + user.uid);
    if (!member) {
      try { member = (await fdb.ref('members/' + user.uid).get()).val() === true; } catch (e) { member = false; }
      if (!member) return gate(`This account isn't on the list yet. In Firebase, add members / ${user.uid} with the value true, then reload.`, false);
      await kset('member:' + user.uid, true);
    }
    open();
    if (watching) return; watching = true;
    fdb.ref('.info/connected').on('value', s => { connected = s.val() === true; status(); if (connected) { flush(); fillAll(); } });
    fdb.ref('boxes').on('value', s => { server = s.val() || {}; rebuild(); }, () => note("This account can't read the boxes. Check the database rules."));
  });
  $('google').onclick = async () => {
    try { await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()); }
    catch (x) {
      if (x.code === 'auth/popup-closed-by-user' || x.code === 'auth/cancelled-popup-request') return;
      $('gmsg').textContent = x.code === 'auth/popup-blocked' ? 'The sign-in window was blocked. Allow pop-ups for this site, then try again.'
        : x.code === 'auth/unauthorized-domain' ? 'In Firebase, add ' + location.hostname + ' under Authentication > Settings > Authorized domains.'
        : x.code === 'auth/operation-not-allowed' ? 'In Firebase, turn on Google under Authentication > Sign-in method.'
        : x.message.replace('Firebase: ', '');
    }
  };
  $('who').onclick = async () => {
    if (outbox.length) { $('note').textContent = 'Some changes are still waiting to sync. Connect to the internet before signing out.'; $('note').hidden = false; return; }
    await auth.signOut(); await kclear(); location.reload();
  };
}

window.STORE = {
  use: async n => n === 'db' ? dbReady : n === 'assets' ? assets : downloads,
  importBackup, start
};
})();

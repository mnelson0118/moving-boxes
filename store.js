// Saves everything on the phone first, then syncs to Firebase when online.
(() => {
const $ = i => document.getElementById(i);
const idb = new Promise((ok, no) => { const r = indexedDB.open('moving-boxes', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = async (mode, f) => { const d = await idb; return new Promise((ok, no) => { const t = d.transaction('kv', mode), r = f(t.objectStore('kv')); t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error); }); };
const kget = k => tx('readonly', s => s.get(k)), kset = (k, v) => tx('readwrite', s => s.put(v, k)), kclear = () => tx('readwrite', s => s.clear());

let fdb, auth, uid, home, view = {}, server = null, outbox = [], connected = false, flushing = false, listener = null, readyDb;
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
const hr = path => fdb.ref('homes/' + home + '/' + path);
async function send(o) {
  const box = hr('boxes/' + o.id);
  if (o.t === 'photo') await hr('photos/' + o.id).set(await kget('ph:' + o.id));
  else if (o.t === 'photodel') await hr('photos/' + o.id).remove();
  else if (o.t === 'delete') await box.remove();
  else if (o.t === 'update') await box.transaction(c => c === null ? c : { ...c, ...o.data }, undefined, false);
  else if (o.force) await box.set(o.data);
  else {
    // Never overwrite a box another phone made with the same number: move to the next free one.
    const r = await box.transaction(c => c && c.created !== o.data.created ? undefined : o.data, undefined, false);
    if (!r.committed) {
      const all = (await hr('boxes').get()).val() || {};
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
  if (!u && fdb && home && connected) { u = (await hr('photos/' + id).get()).val(); if (u) await kset('ph:' + id, u); }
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
const say = t => { $('moved').textContent = t; $('moved').hidden = false; };
const myName = () => auth.currentUser.displayName || auth.currentUser.email || 'Someone';
const within = (p, ms = 10000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

// The phone only ever holds one person's one list. Changing either starts from empty.
async function switchTo(next) {
  await kclear(); await kset('owner', uid); await kset('home', next);
  location.hash = ''; location.reload();
}
// Invite codes: 8 letters and numbers, leaving out the look-alikes I, O, 0 and 1.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(x => LETTERS[x % 32]).join('');
const pretty = c => c.slice(0, 4) + '-' + c.slice(4);

async function join(typed, tell) {
  const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 8) return tell('A code has 8 letters and numbers.');
  if (outbox.length) return tell('Wait for your changes to sync, then try again.');
  tell('Checking…');
  try {
    const inv = (await within(fdb.ref('invites/' + code).get())).val();
    if (!inv || inv.expires < Date.now()) return tell("That code didn't work. Check it, or ask for a new one.");
    if (inv.home === uid) return tell("That's your own code. The other person types it on their phone.");
    if (!confirm(`Join ${inv.name}'s box list? Your own list is kept, and you can go back to it from Share or join.`)) return tell('');
    await within(fdb.ref(`homes/${inv.home}/members/${uid}`).set({ name: myName(), code, joined: Date.now() }));
    await within(fdb.ref('users/' + uid + '/home').set(inv.home));
    await switchTo(inv.home);
  } catch (e) { tell("Couldn't join that list. Check your connection and try again."); }
}

const el = (tag, text, attrs = {}) => Object.assign(document.createElement(tag), { textContent: text, ...attrs });
async function sharing() {
  const body = $('sharebody'); body.textContent = 'Loading…'; $('share').showModal();
  if (!connected) { body.textContent = 'Connect to the internet to manage sharing.'; return; }
  try {
    if (home !== uid) {
      body.replaceChildren(el('p', "You're working in a list someone shared with you."),
        el('button', 'Leave and use my own list', { type: 'button', onclick: async () => {
          if (outbox.length) { body.textContent = 'Wait for your changes to sync first.'; return; }
          if (!confirm('Leave this shared list?')) return;
          await fdb.ref(`homes/${home}/members/${uid}`).remove(); await fdb.ref('users/' + uid + '/home').set(uid); await switchTo(uid);
        } }));
      return;
    }
    const people = Object.entries((await within(hr('members').get())).val() || {});
    const out = el('p', '', { id: 'code', hidden: true });
    const invite = el('button', 'Show my invite code', { type: 'button', onclick: async () => {
      try {
        let code = (await within(hr('invite').get())).val();
        const old = code && (await within(fdb.ref('invites/' + code).get())).val();
        if (!old || code.length !== 8 || old.expires < Date.now() + 3600000) {
          if (old) await within(fdb.ref('invites/' + code).remove());
          code = newCode();
          await within(fdb.ref('invites/' + code).set({ home: uid, name: myName(), expires: Date.now() + 86400000 }));
          await within(hr('invite').set(code));
        }
        out.textContent = pretty(code); out.hidden = false;
      } catch (e) { out.textContent = "Couldn't make a code. Check that the new database rules are published."; out.hidden = false; }
    } });
    const typed = el('input', '', { id: 'joincode', placeholder: 'ABCD-EFGH', maxLength: 12, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, ariaLabel: 'Invite code' });
    const told = el('p', '', { id: 'joinmsg', role: 'status' });
    const form = el('form', '', { onsubmit: e => { e.preventDefault(); join(typed.value, t => { told.textContent = t; }); } });
    form.style.cssText = 'display:grid;gap:8px';
    form.append(el('h3', "Join someone's list"), typed, el('button', 'Join', { className: 'go' }), told);
    body.replaceChildren(form, el('h3', 'Invite someone to yours'), el('p', 'Anyone who signs in and types your code can see, change and delete your boxes. A code works for up to 24 hours.'), invite, out,
      el('p', people.length ? 'People in your list:' : 'Nobody else is in your list.'),
      ...people.map(([id, m]) => {
        const row = el('div', '', { className: 'row' });
        row.append(el('span', m.name), el('button', 'Remove', { type: 'button', onclick: async () => {
          if (!confirm(`Remove ${m.name}? This also turns off your current invite code.`)) return;
          const code = (await hr('invite').get()).val();
          if (code) { await fdb.ref('invites/' + code).remove(); await hr('invite').remove(); }
          await hr('members/' + id).remove(); $('share').close(); sharing();
        } }));
        return row;
      }));
  } catch (e) { body.textContent = "Couldn't load sharing. Check that the new database rules are published."; }
}

function watch() {
  open();
  fdb.ref('.info/connected').on('value', s => { connected = s.val() === true; status(); if (connected) { flush(); fillAll(); } });
  // Joined or left on another device.
  fdb.ref('users/' + uid + '/home').on('value', s => { const h = s.val() || uid; if (h !== home && !outbox.length) switchTo(h); });
  hr('boxes').on('value', s => { server = s.val() || {}; rebuild(); }, async () => {
    if (home === uid) return note("Your boxes can't be read. Check that the database rules are published.");
    await fdb.ref('users/' + uid + '/home').set(uid);
    alert("You no longer have access to that shared list. Switching to your own.");
    await switchTo(uid);
  });
}

async function start() {
  const c = window.FIREBASE_CONFIG;
  if (!c || !c.apiKey || !c.databaseURL) return gate('Almost there: add your Firebase settings to firebase-config.js, then reload.', false);
  firebase.initializeApp(c); auth = firebase.auth(); fdb = firebase.database();
  let watching = false;
  auth.onAuthStateChanged(async user => {
    $('who').hidden = $('tools').hidden = !user;
    if (!user) return gate('Sign in to see your boxes.', true);
    if (watching) return;
    uid = user.uid;
    if ((await kget('owner')) !== uid) { await kclear(); await kset('owner', uid); }
    let h = await kget('home');
    if (!h) {
      try { h = (await within(fdb.ref('users/' + uid + '/home').get())).val() || uid; }
      catch (e) { return gate('Connect to the internet, then reload, to load your boxes the first time.', false); }
      await kset('home', h);
    }
    if (watching) return; watching = true;
    home = h; view = (await kget('boxes')) || {}; outbox = (await kget('outbox')) || [];
    watch();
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
  $('sharing').onclick = sharing;
  $('sharex').onclick = () => $('share').close();
  $('who').onclick = async () => {
    if (outbox.length) return say('Some changes are still waiting to sync. Connect to the internet before signing out.');
    await auth.signOut(); await kclear(); location.reload();
  };
}

window.STORE = {
  use: async n => n === 'db' ? dbReady : n === 'assets' ? assets : downloads,
  importBackup, start
};
})();

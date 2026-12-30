/* Horde Books: the Colouring Book and the Stamp Book (Byron, 2 Dec 2026).
   Members find pages and stamps hiding around the site and they stick in
   their book. Storage is TWO places, and the union wins (8 Dec 2026,
   A member case: their book showed 1 of 27 on one device while she knew she
   had another stamp on another device):
   - this device: localStorage key 'horde_books_<profile_no>' (fast, and
     the only store for guests);
   - the server: member_collections, through the session-checked
     member-books Edge Function (profile_no comes from the login token,
     never the caller). On load a logged-in member pulls the server book
     and merges it in; on a new find the book pushes up. MERGE RULE: the
     union of local and server wins. A server book that is empty never
     wipes local finds, and a local book that is empty never wipes server
     finds. First sync uploads whatever the browser holds. Counts
     (duplicate copies) stay per-device: the server holds presence + first
     found date, one row per item, so a stamp found twice on two different
     devices shows one copy on each, not two.
   Rotation (Byron, 2 Dec): the daily sticker shows on the front page and
   changes when a new crypto drop launches (data/daily-sticker.json); the
   BONUS sticker hides once a day (hidden-finds.js, rotation + 13); one
   colouring page every three days. The same find for everyone that day.
   Duplicates stack: finding the same item again on a later day adds a
   second copy, and the book shows the count. One find per day per item:
   an item already found today does not show again until tomorrow. No
   points for finding, ever. Drop stickers also reconcile from the
   server: after the daily-sticker-claim status call returns, the album
   stamps what the server says this profile owns into the book via
   ensure(), so the album follows the account, not this browser
   (Byron, 4 Dec 2026). */
var HordeBooks = (function () {
  var BOOKS_FN = 'https://tuzzavnacfzveucwhdeq.supabase.co/functions/v1/member-books';
  var BOOKS_APIKEY = 'sb_publishable_YBqWUrDOLRuRb-XmBWLN6Q_JcNQ2Xn-';
  var ROTATION_START = '2026-12-02'; /* day 1: Derp Cat Patch + Colour Me */
  function session() {
    try { return JSON.parse(localStorage.getItem('horde_session') || 'null'); }
    catch (e) { return null; }
  }
  function profileNo() {
    var s = session();
    return (s && s.profile_no) ? String(s.profile_no) : null;
  }
  function storeKey() { return 'horde_books_' + (profileNo() || 'guest'); }
  /* Byron's day: his clock is UTC-5 fixed, no daylight savings. The
     rotation runs on his day, not the visitor's local day, so everyone
     everywhere sees the same find on the same day. Returns
     { dateStr: 'YYYY-MM-DD', dayIndex: days since ROTATION_START }. */
  function byronDay(whenMs) {
    var ms = (typeof whenMs === 'number') ? whenMs : Date.now();
    var b = new Date(ms - 5 * 3600 * 1000);
    var dateStr = b.getUTCFullYear() + '-' +
      String(b.getUTCMonth() + 1).padStart(2, '0') + '-' +
      String(b.getUTCDate()).padStart(2, '0');
    var start = Date.UTC(2026, 11, 2);
    var today = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
    var dayIndex = Math.floor((today - start) / 86400000);
    if (dayIndex < 0) dayIndex = 0;
    return { dateStr: dateStr, dayIndex: dayIndex };
  }
  /* Old stores kept plain arrays of ids (v335-v337). Counts are objects
     id -> copies; migrate arrays to one copy each, keep everything else. */
  function migrate(b) {
    if (!b) b = {};
    var out = { stamps: {}, pages: {}, foundOn: {} };
    ['stamps', 'pages'].forEach(function (kind) {
      var v = b[kind];
      if (Array.isArray(v)) {
        v.forEach(function (id) { if (id) out[kind][id] = 1; });
      } else if (v && typeof v === 'object') {
        Object.keys(v).forEach(function (id) {
          var n = Number(v[id]) || 0;
          if (n > 0) out[kind][id] = n;
        });
      }
    });
    if (b.foundOn && typeof b.foundOn === 'object') {
      Object.keys(b.foundOn).forEach(function (k) {
        if (b.foundOn[k]) out.foundOn[k] = String(b.foundOn[k]);
      });
    }
    return out;
  }
  function load() {
    try {
      var b = JSON.parse(localStorage.getItem(storeKey()) || 'null');
      if (b) return migrate(b);
    } catch (e) {}
    return { stamps: {}, pages: {}, foundOn: {} };
  }
  function save(b) {
    try { localStorage.setItem(storeKey(), JSON.stringify(b)); } catch (e) {}
  }
  function arrFor(b, kind) { return (kind === 'stamp') ? b.stamps : b.pages; }
  /* kind: 'stamp' or 'colouring'. Always adds one copy and returns the
     new total copies of that item (1 the first time, 2 the second...).
     dateStr is Byron's day, 'YYYY-MM-DD'; defaults to today. */
  function collect(kind, id, dateStr) {
    var b = load();
    var arr = arrFor(b, kind);
    var n = (Number(arr[id]) || 0) + 1;
    arr[id] = n;
    b.foundOn[kind + ':' + id] = dateStr || byronDay().dateStr;
    save(b);
    /* Push the new find to the server in the background. The celebration
       never waits on the network, and a failed push loses nothing: the
       find is already saved locally and the next load syncs it up. */
    syncNow();
    return n;
  }
  function has(kind, id) {
    var b = load();
    return (Number(arrFor(b, kind)[id]) || 0) > 0;
  }
  /* Set one copy of an item the server says this profile owns, but only
     if the book does not already hold it. Never increments: a repeat
     visit — or a claim made in another browser — cannot double-count.
     dateStr is the claim day, 'YYYY-MM-DD'; recorded when given.
     Returns the copies held after the call. */
  function ensure(kind, id, dateStr) {
    if (!id) return 0;
    var b = load();
    var arr = arrFor(b, kind);
    var n = Number(arr[id]) || 0;
    if (n > 0) return n;
    arr[id] = 1;
    if (dateStr) b.foundOn[kind + ':' + id] = dateStr;
    save(b);
    return 1;
  }
  function countOf(kind, id) {
    var b = load();
    return Number(arrFor(b, kind)[id]) || 0;
  }
  /* True if this item was already found on the given Byron day. */
  function collectedOn(kind, id, dateStr) {
    var b = load();
    return b.foundOn[kind + ':' + id] === dateStr;
  }
  /* Totals across the whole book (copies, not distinct kinds). */
  function counts() {
    var b = load();
    function total(m) {
      var t = 0;
      Object.keys(m).forEach(function (k) { t += Number(m[k]) || 0; });
      return t;
    }
    return { stamps: total(b.stamps), pages: total(b.pages) };
  }
  /* Distinct kinds owned, for "3 of 27" progress lines. */
  function distinct() {
    var b = load();
    return { stamps: Object.keys(b.stamps).length, pages: Object.keys(b.pages).length };
  }
  /* ---- Server sync (8 Dec 2026) ---- */
  var _syncState = { status: 'idle', lastSync: null, addedStamps: 0, addedPages: 0 };
  var _syncFlight = null;
  var _autoSyncDone = false;
  function token() {
    var s = session();
    return (s && s.token) ? String(s.token) : null;
  }
  function syncState() {
    return { status: _syncState.status, lastSync: _syncState.lastSync,
      addedStamps: _syncState.addedStamps, addedPages: _syncState.addedPages };
  }
  /* Merge a server book ({ stamps: {id: found_at}, pages: {id: found_at} })
     into the local book. ONLY ADDS: an item the server holds and local
     lacks goes in with one copy and the server's found date; everything
     local already holds is untouched, counts included. Returns how many
     items were added, { stamps, pages }. */
  function mergeServerBook(server) {
    var added = { stamps: 0, pages: 0 };
    if (!server || typeof server !== 'object') return added;
    var b = load();
    var changed = false;
    [['stamps', 'stamp'], ['pages', 'colouring']].forEach(function (pair) {
      var field = pair[0], kind = pair[1];
      var m = server[field];
      if (!m || typeof m !== 'object') return;
      Object.keys(m).forEach(function (id) {
        var arr = arrFor(b, kind);
        if ((Number(arr[id]) || 0) > 0) return;
        arr[id] = 1;
        var at = String(m[id] || '');
        if (at) b.foundOn[kind + ':' + id] = at.slice(0, 10);
        added[field]++;
        changed = true;
      });
    });
    if (changed) save(b);
    return added;
  }
  function fetchWithTimeout(url, opts, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; reject(new Error('timeout')); }
      }, ms);
      fetch(url, opts).then(function (r) {
        if (!done) { done = true; clearTimeout(timer); resolve(r); }
      }).catch(function (e) {
        if (!done) { done = true; clearTimeout(timer); reject(e); }
      });
    });
  }
  /* One sync: push the whole local book up, pull the server book down,
     merge by union. Guests never call it (no session, no server write).
     Never throws and never blocks the page: on any failure the local
     book is untouched and the next load tries again. Returns a promise
     of the merge result, or null when there was no sync to do. */
  function syncNow() {
    var tok = token();
    if (!tok) { _syncState.status = 'guest'; return Promise.resolve(null); }
    if (_syncFlight) return _syncFlight;
    _syncState.status = 'syncing';
    var b = load();
    var payload = {
      action: 'sync', token: tok,
      books: { stamps: b.stamps, pages: b.pages, foundOn: b.foundOn }
    };
    _syncFlight = fetchWithTimeout(BOOKS_FN, {
      method: 'POST',
      headers: {
        apikey: BOOKS_APIKEY,
        Authorization: 'Bearer ' + BOOKS_APIKEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    }, 8000).then(function (r) { return r.json(); }).then(function (res) {
      _syncFlight = null;
      if (!res || !res.ok) { _syncState.status = 'offline'; return null; }
      var added = mergeServerBook(res);
      _syncState.status = 'ok';
      _syncState.lastSync = Date.now();
      _syncState.addedStamps = added.stamps;
      _syncState.addedPages = added.pages;
      if ((added.stamps + added.pages) > 0) {
        try {
          var ev = null;
          if (typeof window !== 'undefined' && window.CustomEvent) {
            ev = new window.CustomEvent('horde-books-synced', { detail: added });
            window.dispatchEvent(ev);
          }
        } catch (e) {}
      }
      return added;
    }).catch(function () {
      _syncFlight = null;
      _syncState.status = 'offline';
      return null;
    });
    return _syncFlight;
  }
  /* First sync of the page, shortly after load, for logged-in members
     only. The book renders from local storage first, so a slow or dead
     server never holds the page up; the sync event re-renders when the
     server adds items. */
  function autoSync() {
    if (_autoSyncDone) return;
    _autoSyncDone = true;
    if (!token()) { _syncState.status = 'guest'; return; }
    setTimeout(function () { syncNow(); }, 500);
  }
  autoSync();

  return {
    session: session, profileNo: profileNo, collect: collect, has: has,
    ensure: ensure,
    countOf: countOf, collectedOn: collectedOn, counts: counts,
    distinct: distinct, load: load, byronDay: byronDay,
    sync: syncNow, syncState: syncState,
    rotationStart: ROTATION_START
  };
})();
